// E-mail change (supabase/functions/_shared/email-change.ts): a session plus
// the password is not enough, the change needs a code from the NEW and one
// from the CURRENT inbox. Regression tests for the takeover chain
// "stolen session → set a password → move the login to another mailbox".
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rendered } from "../../supabase/functions/_shared/emails";
import { FakeDb } from "./fakes";

type Mail = { to: string; label: string; mail: Rendered };
const sent: Mail[] = [];
const slots = { claimed: [] as string[], released: [] as string[] };
let failLabel: string | null = null;

vi.mock("../../supabase/functions/_shared/authmail.ts", () => ({
  normalizeEmail: (raw: unknown) =>
    typeof raw === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw.trim()) ? raw.trim().toLowerCase() : null,
  enforceIpLimit: vi.fn(async () => undefined),
  claimRate: vi.fn(async () => true),
  claimAddressSlot: vi.fn(async (_admin: unknown, email: string, purpose: string) => {
    slots.claimed.push(`${purpose}:${email}`);
  }),
  releaseSlot: vi.fn(async (_admin: unknown, email: string, purpose: string) => {
    slots.released.push(`${purpose}:${email}`);
  }),
  deliverAuthEmail: vi.fn(async (_admin: unknown, to: string, mail: Rendered, label: string) => {
    if (label === failLabel) return false;
    sent.push({ to, label, mail });
    return true;
  }),
}));
const reauth = vi.hoisted(() => ({ requireCurrentPassword: vi.fn(async () => undefined) }));
vi.mock("../../supabase/functions/_shared/reauth.ts", () => reauth);

type Mod = typeof import("../../supabase/functions/_shared/email-change");
let mod: Mod;

beforeAll(async () => {
  vi.stubGlobal("Deno", {
    env: { get: (key: string) => (key === "SUPABASE_SERVICE_ROLE_KEY" ? "service-role-secret" : undefined) },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mod = await import("../../supabase/functions/_shared/email-change");
});

const USER = { id: "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10", email: "anna@example.com" };
const req = new Request("https://example.test/functions/v1/account-email", { method: "POST" });

/** FakeDb plus what the e-mail change needs: Auth admin and the two RPCs, emulated like the SQL. */
function makeDb() {
  const db = new FakeDb();
  db.tables.email_change_requests = [];
  const updates: Array<{ id: string; attrs: Record<string, unknown> }> = [];
  const admin = Object.assign(db, {
    auth: {
      admin: {
        updateUserById: vi.fn(async (id: string, attrs: Record<string, unknown>) => {
          updates.push({ id, attrs });
          return { data: { user: { id } }, error: null };
        }),
      },
    },
  });
  db.rpc = (fn: string, args: Record<string, unknown>) => {
    db.rpcCalls.push({ fn, args });
    if (fn === "auth_signup_account_state") return Promise.resolve({ data: [], error: null });
    if (fn !== "consume_email_change_code") return Promise.resolve({ data: null, error: null });
    // Same rules as public.consume_email_change_code in the migration
    const rows = db.tables.email_change_requests;
    const r = rows.find((x) => x.user_id === args.p_user);
    if (!r) return Promise.resolve({ data: { status: "none" }, error: null });
    const drop = () => (db.tables.email_change_requests = rows.filter((x) => x !== r));
    if (Date.parse(String(r.expires_at)) <= Date.now() || String(r.old_email).toLowerCase() !== String(args.p_old_email).toLowerCase()) {
      drop();
      return Promise.resolve({ data: { status: "expired" }, error: null });
    }
    const newOk = args.p_new_code_hash != null && r.new_code_hash === args.p_new_code_hash;
    const oldOk = args.p_old_code_hash != null && r.old_code_hash === args.p_old_code_hash;
    if (newOk && oldOk) {
      drop();
      return Promise.resolve({ data: { status: "ok", new_email: r.new_email }, error: null });
    }
    r.attempts = Number(r.attempts) + 1;
    if (Number(r.attempts) >= Number(args.p_max_attempts)) {
      drop();
      return Promise.resolve({ data: { status: "locked" }, error: null });
    }
    return Promise.resolve({ data: { status: "invalid", new_ok: newOk, old_ok: oldOk }, error: null });
  };
  return { db, admin: admin as unknown as Parameters<Mod["startEmailChange"]>[0], updates };
}

const codeIn = (m: Mail) => /\b(\d{8})\b/.exec(m.mail.subject)?.[1] ?? null;

async function codeOf(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return "no error";
}

beforeEach(() => {
  sent.length = 0;
  slots.claimed.length = 0;
  slots.released.length = 0;
  failLabel = null;
  reauth.requireCurrentPassword.mockClear();
});
afterEach(() => vi.clearAllTimers());

describe("startEmailChange", () => {
  it("checks the password and sends one code to the new and a different one to the current address", async () => {
    const { db, admin } = makeDb();
    const res = await mod.startEmailChange(admin, req, USER, { new_email: " Neu@Example.org ", password: "pw" });

    expect(res).toMatchObject({ ok: true, email: "neu@example.org", old_email: "anna@example.com" });
    expect(reauth.requireCurrentPassword).toHaveBeenCalledWith(admin, USER.id, "anna@example.com", "pw");
    expect(sent.map((m) => [m.to, m.label])).toEqual([
      ["neu@example.org", "email_change_code"],
      ["anna@example.com", "email_change_code_old"],
    ]);
    const [codeNew, codeOld] = sent.map(codeIn);
    expect(codeNew).toMatch(/^\d{8}$/);
    expect(codeOld).toMatch(/^\d{8}$/);
    expect(codeNew).not.toBe(codeOld);

    // The mail to the current address names the requested one (masked) and how to stop it
    const toOld = sent[1].mail;
    expect(toOld.text).toContain("ne***@example.org");
    expect(toOld.text).not.toContain("neu@example.org");
    expect(toOld.text).toMatch(/Passwort/);
    // (the shared footer's separator line is not part of this template)
    expect(`${toOld.subject}${toOld.text.split("\n-- \n")[0]}`).not.toMatch(/[—–]/);

    // Only hashes are stored, bound to the inbox, with the address the code went to
    const [row] = db.tables.email_change_requests;
    expect(row).toMatchObject({ user_id: USER.id, old_email: "anna@example.com", new_email: "neu@example.org", attempts: 0 });
    expect(row.new_code_hash).toBe(await mod.emailChangeCodeHash(USER.id, "new", codeNew!));
    expect(row.old_code_hash).toBe(await mod.emailChangeCodeHash(USER.id, "old", codeOld!));
    expect(JSON.stringify(row)).not.toContain(codeNew!);
    expect(JSON.stringify(row)).not.toContain(codeOld!);
    expect(slots.claimed).toEqual(["email_change:neu@example.org", "email_change_old:anna@example.com"]);
  });

  it("drops the request when the mail to the current address cannot be sent", async () => {
    const { db, admin } = makeDb();
    failLabel = "email_change_code_old";
    expect(await codeOf(() => mod.startEmailChange(admin, req, USER, { new_email: "neu@example.org", password: "pw" })))
      .toBe("email_failed");
    expect(db.tables.email_change_requests).toEqual([]);
    expect(slots.released.sort()).toEqual(["email_change:neu@example.org", "email_change_old:anna@example.com"]);
  });

  it("refuses the same address and a missing password", async () => {
    const { admin } = makeDb();
    expect(await codeOf(() => mod.startEmailChange(admin, req, USER, { new_email: "ANNA@example.com", password: "pw" })))
      .toBe("email_unchanged");
    expect(await codeOf(() => mod.startEmailChange(admin, req, USER, { new_email: "neu@example.org" })))
      .toBe("missing_fields");
    expect(sent).toEqual([]);
  });
});

describe("confirmEmailChange", () => {
  async function started() {
    const ctx = makeDb();
    await mod.startEmailChange(ctx.admin, req, USER, { new_email: "neu@example.org", password: "pw" });
    const [codeNew, codeOld] = sent.map(codeIn) as [string, string];
    sent.length = 0;
    return { ...ctx, codeNew, codeOld };
  }

  it("changes the login address only with both codes, then tells the old address", async () => {
    const { admin, updates, codeNew, codeOld, db } = await started();
    const after = vi.fn(async () => undefined);
    const res = await mod.confirmEmailChange(admin, USER, { code_new: codeNew, code_old: codeOld }, after);

    expect(res).toEqual({ ok: true, email: "neu@example.org" });
    expect(updates).toEqual([{ id: USER.id, attrs: { email: "neu@example.org", email_confirm: true } }]);
    expect(after).toHaveBeenCalledWith("neu@example.org");
    expect(sent.map((m) => [m.to, m.label])).toEqual([["anna@example.com", "email_changed"]]);
    const call = db.rpcCalls.find((c) => c.fn === "consume_email_change_code")!;
    expect(call.args).toMatchObject({ p_user: USER.id, p_old_email: "anna@example.com", p_max_attempts: 5 });
    expect(db.tables.email_change_requests).toEqual([]);
  });

  it("refuses the code from the new inbox alone (attacker with a session and their own mailbox)", async () => {
    const { admin, updates, codeNew, db } = await started();
    expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code_new: codeNew }, vi.fn()))).toBe("invalid_code_old");
    expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code: codeNew }, vi.fn()))).toBe("invalid_code");
    expect(db.rpcCalls.some((c) => c.fn === "consume_email_change_code")).toBe(false);
    expect(updates).toEqual([]);
  });

  it("refuses a guessed code for the current inbox and counts the try", async () => {
    const { admin, updates, codeNew, codeOld, db } = await started();
    const wrong = codeOld === "00000000" ? "11111111" : "00000000";
    expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code_new: codeNew, code_old: wrong }, vi.fn())))
      .toBe("invalid_code_old");
    expect(db.tables.email_change_requests[0].attempts).toBe(1);
    expect(updates).toEqual([]);
  });

  it("does not accept the two codes swapped", async () => {
    const { admin, updates, codeNew, codeOld } = await started();
    expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code_new: codeOld, code_old: codeNew }, vi.fn())))
      .toBe("invalid_code");
    expect(updates).toEqual([]);
  });

  it("ends the request after 5 wrong tries", async () => {
    const { admin, updates, codeNew, codeOld } = await started();
    const wrong = codeOld === "00000000" ? "11111111" : "00000000";
    for (let i = 0; i < 4; i++) {
      expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code_new: codeNew, code_old: wrong }, vi.fn())))
        .toBe("invalid_code_old");
    }
    expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code_new: codeNew, code_old: wrong }, vi.fn())))
      .toBe("code_expired");
    // even the right codes no longer work
    expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code_new: codeNew, code_old: codeOld }, vi.fn())))
      .toBe("code_expired");
    expect(updates).toEqual([]);
  });

  it("refuses when the login address is no longer the one the code went to", async () => {
    const { admin, updates, codeNew, codeOld } = await started();
    const moved = { ...USER, email: "other@example.com" };
    expect(await codeOf(() => mod.confirmEmailChange(admin, moved, { code_new: codeNew, code_old: codeOld }, vi.fn())))
      .toBe("code_expired");
    expect(updates).toEqual([]);
  });

  it("is void once the request is dropped (cancel, password change)", async () => {
    const { admin, updates, codeNew, codeOld } = await started();
    await mod.dropEmailChange(admin, USER.id);
    expect(await codeOf(() => mod.confirmEmailChange(admin, USER, { code_new: codeNew, code_old: codeOld }, vi.fn())))
      .toBe("code_expired");
    expect(updates).toEqual([]);
  });
});
