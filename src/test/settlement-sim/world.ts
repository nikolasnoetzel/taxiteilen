// The simulated world for the settlement integration tests (spec J.2/J.3):
// the REAL edge-function handlers (supabase/functions/*/index.ts) run against
// MemDb (mem-db.ts) and StripeSim (stripe-sim.ts) under a simulated clock.
//
// The test files mock five module specifiers (vi.mock is hoisted per file, so
// every sim test file carries the same block, see SIM_MOCKS below):
//   https://deno.land/std@0.190.0/http/server.ts  serve() hands the handler to the registry
//   https://esm.sh/stripe@18.5.0                  new Stripe() = the current world's StripeSim
//   @supabase/supabase-js (npm: alias)            createClient() = a PostgREST facade on MemDb
//   supabase/functions/_shared/mailer.ts          sendEmail() = the world's mailbox (Resend)
//   npm:jpeg-js@0.4.4 (alias in vitest.config.ts) a deterministic decoder for sim photos
import { vi } from "vitest";
import { MemDb, type Row } from "./mem-db";
import { StripeSim, type SimEvent } from "./stripe-sim";
import { receiptPhoto } from "./jpeg-js-stub";

// No static import of edge-function modules here: the vi.mock factories import
// this file, and those modules import the mocked specifiers themselves. The
// specifiers are computed, so vitest resolves them at run time while the app
// type check (tsconfig.app.json includes src/) does not pull the Deno sources in.
const FUNCTIONS_DIR = "../../../supabase/functions";
const importEdge = (path: string): Promise<any> => import(/* @vite-ignore */ `${FUNCTIONS_DIR}/${path}`);

async function resetSettlementConfigCache() {
  (await importEdge("_shared/settlement-io.ts")).resetSettlementConfigCache();
}

type Handler = (req: Request) => Promise<Response>;

/** The edge functions the simulation can call (supabase/functions/<name>/index.ts). */
const FUNCTIONS = [
  "accept-terms",
  "admin-moderation",
  "admin-record-complaint",
  "account-delete",
  "account-export",
  "attest-ride",
  "cancel-membership",
  "cancel-ride",
  "create-ride",
  "cron-lock-rides",
  "cron-payout",
  "cron-receipt-retention",
  "cron-reminders",
  "cron-settlement",
  "declare-no-receipt",
  "join-ride",
  "mark-no-show",
  "object-receipt",
  "open-dispute",
  "process-email-queue",
  "report-chat-message",
  "resolve-dispute",
  "respond-objection",
  "review-receipt",
  "set-quote",
  "set-settlement-config",
  "settlement-correction",
  "stripe-webhook",
  "submit-receipt",
  "takeover-initiator",
];
const LOADERS: Record<string, () => Promise<unknown>> =
  Object.fromEntries(FUNCTIONS.map((name) => [name, () => importEdge(`${name}/index.ts`)]));

export const ENV: Record<string, string> = {
  SUPABASE_URL: "http://supabase.sim",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  SUPABASE_ANON_KEY: "anon-key",
  STRIPE_SECRET_KEY: "sk_test_sim",
  STRIPE_WEBHOOK_SIGNING_SECRET: "whsec_platform",
  STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET: "whsec_connect",
  RESEND_API_KEY: "re_sim",
  ADMIN_ALERT_EMAIL: "admin@taxiteilen.test",
  SITE_URL: "https://taxi-teilen.de",
};
export const CRON_SECRET = "cron-secret-sim";
export const ADMIN_EMAIL = ENV.ADMIN_ALERT_EMAIL;

interface SimGlobals {
  world: World | null;
  serve: Handler | null;
  handlers: Map<string, Handler>;
}
export function simGlobals(): SimGlobals {
  const g = globalThis as unknown as { __settlementSim?: SimGlobals };
  return (g.__settlementSim ??= { world: null, serve: null, handlers: new Map() });
}
export function currentWorld(): World {
  const w = simGlobals().world;
  if (!w) throw new Error("settlement sim: no world");
  return w;
}

export interface Mail { to: string; subject: string; text: string; html: string; idempotencyKey?: string; at: string }
export interface Reply { status: number; body: any }

export class World {
  db = new MemDb();
  stripe = new StripeSim();
  /** Mails Resend accepted. */
  mailbox: Mail[] = [];
  /** Resend answers for the next sends: an error status makes sendEmail throw (EmailSendError). */
  /** Resend failures for the next sends (optionally only for one recipient; `sticky` = every send fails). */
  mailFailures: Array<{ status: number; message?: string; to?: string; sticky?: boolean }> = [];
  /** The failure the next send to `to` hits, if any (consumed unless sticky). */
  takeMailFailure(to: string): { status: number; message?: string } | undefined {
    const i = this.mailFailures.findIndex((f) => !f.to || f.to === to);
    if (i < 0) return undefined;
    const f = this.mailFailures[i];
    if (!f.sticky) this.mailFailures.splice(i, 1);
    return f;
  }
  unexpectedFetches: string[] = [];
  /** console output of the functions (silenced, kept for failure messages). */
  logs: Array<{ level: string; text: string }> = [];
  /** Delivered webhook events with the HTTP status the function answered. */
  webhookLog: Array<{ type: string; status: number; id: string }> = [];
  private users = new Map<string, Row>();

  /** A fresh world (database, Stripe, mailbox) at `start`; it becomes the current one. */
  static async create(start = "2026-12-14T08:00:00.000Z"): Promise<World> {
    const w = new World(start);
    await resetSettlementConfigCache();
    for (const level of ["error", "warn", "info", "log"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        if (typeof args[0] === "string" && args[0].startsWith("DBG")) process.stdout.write(args.join(" ") + "\n");
        w.logs.push({ level, text: args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : typeof a === "string" ? a : JSON.stringify(a))).join(" ") });
      });
    }
    return w;
  }

  private constructor(start: string) {
    simGlobals().world = this;
    vi.setSystemTime(new Date(start));
    (globalThis as { Deno?: unknown }).Deno = {
      env: { get: (k: string) => ENV[k] },
      serve: (h: Handler) => { simGlobals().serve = h; },
    };
    vi.stubGlobal("fetch", async (url: string) => {
      this.unexpectedFetches.push(String(url));
      return new Response("not available in the simulation", { status: 503 });
    });
    this.seedBase();
  }

  // ------------------------------------------------------------------ clock
  now(): number {
    return Date.now();
  }
  iso(offsetMs = 0): string {
    return new Date(Date.now() + offsetMs).toISOString();
  }
  setTime(at: string | number | Date) {
    vi.setSystemTime(new Date(at));
  }
  advance(ms: number) {
    vi.setSystemTime(new Date(Date.now() + ms));
  }
  /** Advance in `stepMin` steps, running the scheduled jobs after every step (pg_cron). */
  async advanceWithCrons(totalMs: number, stepMin = 10, jobs: string[] = ["cron-settlement", "cron-payout", "cron-lock-rides"]) {
    const end = Date.now() + totalMs;
    while (Date.now() < end) {
      this.advance(Math.min(stepMin * 60_000, end - Date.now()));
      await this.runJobs(jobs);
    }
  }
  async runJobs(jobs: string[] = ["cron-lock-rides", "cron-settlement", "cron-payout"]) {
    for (const job of jobs) {
      const r = await this.cron(job);
      if (r.status !== 200) throw new Error(`${job} answered ${r.status}: ${JSON.stringify(r.body)}\n${this.lastErrors()}`);
      await this.deliverWebhooks();
      await this.processMail();
    }
  }

  // ------------------------------------------------------------------ seed
  private seedBase() {
    const db = this.db;
    db.insertRow("app_settings", { key: "cron_secret", value: CRON_SECRET });
    db.insertRow("email_send_state", { id: 1, send_delay_ms: 0, batch_size: 50 });
    for (const [key, value] of Object.entries({
      receipt_model_enabled: false, review_mode: "manual", fee_pct: 15, buffer_pct: 10, terms_version_receipt: "receipt-1",
    })) db.insertRow("settlement_config", { key, value });
    const ham = db.insertRow("hubs", { code: "HAM", name: "Hamburg Airport", city_name: "Hamburg" });
    const muc = db.insertRow("hubs", { code: "MUC", name: "Flughafen München", city_name: "München" });
    const kiel = db.insertRow("cities", { slug: "kiel", name: "Kiel" });
    const munich = db.insertRow("cities", { slug: "muenchen", name: "München" });
    // Kiel: not calibrated per direction -> Richtpreis falls back to the fixed price (150 €), the spec's example ride.
    db.insertRow("routes", {
      id: "00000000-0000-4000-8000-00000000a001", hub_id: ham.id, city_id: kiel.id, fixed_price_cents: 15000, duration_min: 75,
      distance_km: 95, fare_low_to_hub_cents: 13000, fare_low_from_hub_cents: 13000, fare_high_to_hub_cents: 17000, fare_high_from_hub_cents: 17000,
      large_vehicle_surcharge_cents: 1500,
    });
    // München: calibrated per direction, large-vehicle surcharge added to the Richtpreis (and so to the cap).
    db.insertRow("routes", {
      id: "00000000-0000-4000-8000-00000000a002", hub_id: muc.id, city_id: munich.id, fixed_price_cents: 11000, duration_min: 40,
      distance_km: 38, richtpreis_to_hub_cents: 9600, richtpreis_from_hub_cents: 9600, fare_low_to_hub_cents: 8000,
      fare_low_from_hub_cents: 8000, fare_high_to_hub_cents: 10600, fare_high_from_hub_cents: 10600, large_vehicle_surcharge_cents: 1000,
    });
  }
  static KIEL = "00000000-0000-4000-8000-00000000a001";
  static MUNICH = "00000000-0000-4000-8000-00000000a002";

  async setConfig(key: string, value: unknown) {
    const row = this.db.find("settlement_config", (r) => r.key === key);
    if (row) this.db.updateRow("settlement_config", row, { value });
    else this.db.insertRow("settlement_config", { key, value });
    await resetSettlementConfigCache();
  }
  async enableReceiptModel() {
    await this.setConfig("receipt_model_enabled", true);
  }

  /** A user with profile; payees get a Connect account (ready unless `connect: "pending"`). */
  user(name: string, opts: { connect?: "ready" | "pending" | "none"; admin?: boolean; terms?: boolean; bank?: string } = {}): string {
    const id = this.db.uuid();
    const email = `${name.toLowerCase()}@sim.test`;
    let account: string | null = null;
    if ((opts.connect ?? "none") !== "none") {
      account = `acct_${name.toLowerCase()}`;
      this.stripe.addAccount(account, opts.connect === "ready", opts.bank);
    }
    this.db.insertRow("profiles", {
      user_id: id, email, full_name: name, stripe_connect_account_id: account,
      stripe_connect_onboarding_complete: opts.connect === "ready", is_admin: !!opts.admin, blocked_at: null,
    });
    if (opts.terms) this.db.insertRow("terms_acceptances", { user_id: id, version: "receipt-1", source: "terms_gate" });
    this.users.set(id, { id, email, name });
    this.db.users.set(id, { id, email });
    return id;
  }
  emailOf(userId: string): string {
    return this.users.get(userId)!.email;
  }

  // ------------------------------------------------------------------ calls
  private async handler(name: string): Promise<Handler> {
    const reg = simGlobals().handlers;
    if (!reg.has(name)) {
      const load = LOADERS[name];
      if (!load) throw new Error(`settlement sim: unknown function ${name}`);
      simGlobals().serve = null;
      await load();
      const h = simGlobals().serve;
      if (!h) throw new Error(`settlement sim: ${name} registered no handler`);
      reg.set(name, h);
    }
    return reg.get(name)!;
  }
  private async send(name: string, headers: Record<string, string>, body: string): Promise<Reply> {
    const h = await this.handler(name);
    const res = await h(new Request(`${ENV.SUPABASE_URL}/functions/v1/${name}`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: ENV.SITE_URL, ...headers }, body,
    }));
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* plain text */ }
    return { status: res.status, body: parsed };
  }
  /** A logged-in user calls a function. */
  call(name: string, userId: string, body: Row = {}): Promise<Reply> {
    return this.send(name, { Authorization: `Bearer user:${userId}` }, JSON.stringify(body));
  }
  /** Same, and fails the test on a non-2xx answer. */
  async ok(name: string, userId: string, body: Row = {}): Promise<any> {
    const r = await this.call(name, userId, body);
    if (r.status >= 300) throw new Error(`${name} answered ${r.status}: ${JSON.stringify(r.body)}\n${this.lastErrors()}`);
    return r.body;
  }
  lastErrors(n = 3): string {
    return this.logs.filter((l) => l.level === "error").slice(-n).map((l) => l.text.slice(0, 1500)).join("\n");
  }
  cron(name: string): Promise<Reply> {
    return this.send(name, { "x-cron-secret": CRON_SECRET }, "{}");
  }

  // ------------------------------------------------------------------ Stripe webhooks
  /**
   * Delivers queued Stripe events to stripe-webhook (in order, until none are
   * left). A non-2xx answer keeps the event queued, as Stripe retries.
   * `duplicate`: every event is delivered twice. `reverse`: newest first.
   */
  async deliverWebhooks(opts: { duplicate?: boolean; reverse?: boolean; only?: (e: SimEvent) => boolean } = {}): Promise<void> {
    for (let round = 0; round < 20; round++) {
      const batch = this.stripe.outbox.filter((e) => !opts.only || opts.only(e));
      if (batch.length === 0) return;
      this.stripe.outbox = this.stripe.outbox.filter((e) => !batch.includes(e));
      if (opts.reverse) batch.reverse();
      for (const e of batch) {
        for (let k = 0; k < (opts.duplicate ? 2 : 1); k++) {
          const r = await this.deliverEvent(e);
          if (r.status >= 300) { this.stripe.outbox.push(e); break; }
        }
      }
      if (this.stripe.outbox.every((e) => batch.includes(e))) return; // only failed redeliveries left
    }
  }
  async deliverEvent(e: SimEvent): Promise<Reply> {
    const secret = e.type === "account.updated" ? ENV.STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET : ENV.STRIPE_WEBHOOK_SIGNING_SECRET;
    const r = await this.send("stripe-webhook", { "stripe-signature": `t=0,v1=${secret}` }, JSON.stringify(e));
    this.webhookLog.push({ type: e.type, status: r.status, id: e.id });
    this.stripe.delivered.push(e);
    return r;
  }

  // ------------------------------------------------------------------ mail
  /** Runs process-email-queue until the queue is drained (or nothing moves). */
  async processMail(maxRuns = 10): Promise<void> {
    for (let i = 0; i < maxRuns; i++) {
      const before = (this.db.queues.transactional_emails ?? []).length;
      if (before === 0) return;
      const r = await this.cron("process-email-queue");
      if (r.status !== 200) throw new Error(`process-email-queue answered ${r.status}`);
      const after = (this.db.queues.transactional_emails ?? []).length;
      if (after === before) return; // failed sends stay invisible until the visibility timeout
    }
  }
  /** Resend side of mailer.sendEmail (mocked; the mock throws EmailSendError for queued mailFailures). */
  acceptMail(mail: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }): string {
    if (mail.idempotencyKey && this.mailbox.some((m) => m.idempotencyKey === mail.idempotencyKey)) return "dup";
    this.mailbox.push({ ...mail, at: this.iso() });
    return `re_${this.mailbox.length}`;
  }
  mailsTo(userIdOrEmail: string): Mail[] {
    const email = this.users.get(userIdOrEmail)?.email ?? userIdOrEmail;
    return this.mailbox.filter((m) => m.to === email);
  }
  adminMails(): Mail[] {
    return this.mailbox.filter((m) => m.to === ADMIN_EMAIL);
  }
  queued(): Row[] {
    return (this.db.queues.transactional_emails ?? []).map((m) => m.message);
  }

  // ------------------------------------------------------------------ storage (what the browser uploads)
  upload(bucket: string, path: string, bytes: Uint8Array, owner: string) {
    this.db.storage.set(`${bucket}/${path}`, { bucket, path, bytes, owner, created_at: this.iso() });
  }
  /** Upload a receipt photo as the frontend does (receipt-capture.ts): `{ride}/{uuid}.jpg`. */
  uploadReceipt(rideId: string, owner: string, scene: string, shot = 1): string {
    const path = `${rideId}/${this.db.uuid()}.jpg`;
    this.upload("receipts", path, receiptPhoto(scene, shot), owner);
    return path;
  }

  // ------------------------------------------------------------------ views on the state
  settlement(rideId: string): Row {
    return this.db.one("ride_settlements", (s) => s.ride_group_id === rideId);
  }
  ride(rideId: string): Row {
    return this.db.one("ride_groups", (g) => g.id === rideId);
  }
  paymentOf(rideId: string, userId: string): Row {
    return this.db.all("payments", (p) => p.ride_group_id === rideId && p.user_id === userId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  }
  membershipOf(rideId: string, userId: string): Row {
    return this.db.all("memberships", (m) => m.ride_group_id === rideId && m.user_id === userId)
      .sort((a, b) => Date.parse(b.joined_at) - Date.parse(a.joined_at))[0];
  }
  transfersOf(rideId: string): Row[] {
    const pays = new Set(this.db.all("payments", (p) => p.ride_group_id === rideId).map((p) => p.id));
    return this.stripe.transferList.filter((t) => pays.has(t.metadata.payment_id) || t.transfer_group === `ride_${rideId}`);
  }
  events(rideId: string, kind?: string): Row[] {
    return this.db.all("settlement_events", (e) => e.ride_group_id === rideId && (!kind || e.kind === kind));
  }

  // ------------------------------------------------------------------ flows
  /** Rider books and pays through Checkout (join-ride, Stripe, webhook), then mail goes out. */
  async joinAndPay(rideId: string, riderId: string, persons = 1, card?: string): Promise<Row> {
    const res = await this.ok("join-ride", riderId, { ride_group_id: rideId, num_persons: persons });
    const session = [...this.stripe.sessions.values()].find((s) => s.url === res.url) ??
      [...this.stripe.sessions.values()].filter((s) => s.metadata.ride_group_id === rideId && s.status === "open").pop();
    if (!session) throw new Error(`no checkout session for ${JSON.stringify(res)}`);
    this.stripe.pay(session.id, card ?? `card_${riderId.slice(-4)}`);
    await this.deliverWebhooks();
    await this.processMail();
    return this.paymentOf(rideId, riderId);
  }
}

/** Fake supabase-js client on the current world's MemDb (both service role and anon keys). */
export function fakeSupabaseClient() {
  const db = () => currentWorld().db;
  const bucketApi = (bucket: string) => ({
    list: async (folder: string, opts?: { search?: string; limit?: number }) => {
      const objs = [...db().storage.values()].filter((o) => o.bucket === bucket && o.path.startsWith(`${folder}/`) &&
        !o.path.slice(folder.length + 1).includes("/") && (!opts?.search || o.path.slice(folder.length + 1).includes(opts.search)));
      return {
        data: objs.slice(0, opts?.limit ?? 100).map((o) => ({
          // Like storage-js: list() never returns the owner (storage_object_owner does).
          name: o.path.slice(folder.length + 1), id: o.path, created_at: o.created_at, metadata: { size: o.bytes.length },
        })),
        error: null,
      };
    },
    download: async (path: string) => {
      const o = db().storage.get(`${bucket}/${path}`);
      if (!o) return { data: null, error: { message: "Object not found" } };
      // a Blob-like (jsdom's Blob has no arrayBuffer())
      const bytes = o.bytes.slice();
      return { data: { size: bytes.length, type: "image/jpeg", arrayBuffer: async () => bytes.buffer }, error: null };
    },
    remove: async (paths: string[]) => {
      const removed = paths.filter((p) => db().storage.delete(`${bucket}/${p}`)).map((p) => ({ name: p }));
      return { data: removed, error: null };
    },
    upload: async (path: string, body: Uint8Array) => {
      db().storage.set(`${bucket}/${path}`, { bucket, path, bytes: body, owner: null, created_at: new Date().toISOString() });
      return { data: { path }, error: null };
    },
    createSignedUrl: async (path: string, expires: number) => ({ data: { signedUrl: `https://storage.sim/${bucket}/${path}?e=${expires}` }, error: null }),
  });
  return {
    from: (table: string) => db().from(table),
    rpc: (fn: string, args?: Row) => db().rpc(fn, args ?? {}),
    storage: { from: bucketApi },
    auth: {
      getUser: async (token: string) => {
        const id = token.startsWith("user:") ? token.slice(5) : null;
        const u = id ? db().users.get(id) : undefined;
        return u ? { data: { user: { id: u.id, email: u.email } }, error: null } : { data: { user: null }, error: { message: "invalid JWT" } };
      },
      admin: {
        getUserById: async (id: string) => ({ data: { user: db().users.get(id) ?? null }, error: null }),
      },
    },
  };
}

/** `new Stripe(...)` in the sim: always the current world's StripeSim. */
export function FakeStripe(this: unknown) {
  return new Proxy({}, { get: (_t, k) => (currentWorld().stripe as any)[k] });
}
FakeStripe.createFetchHttpClient = () => ({});
FakeStripe.createSubtleCryptoProvider = () => ({});
