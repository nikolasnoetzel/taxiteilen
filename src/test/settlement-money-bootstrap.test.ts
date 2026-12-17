// scripts/stripe-bootstrap.mjs: diff-and-update of the webhook endpoints and
// the --verify checklist (spec C.5, C.6, K.1). Pure planning functions only:
// the script itself is never run against Stripe from tests.
import { describe, expect, it } from "vitest";
import * as bootstrap from "../../scripts/stripe-bootstrap.mjs";

const {
  ENDPOINTS, PLATFORM_EVENTS, enabledEventsParams, missingEvents, payoutScheduleIssue, planEndpoint, verifyIssues, webhookUrl,
} = bootstrap as unknown as {
  ENDPOINTS: Array<{ label: string; connect: boolean; events: string[] }>;
  PLATFORM_EVENTS: string[];
  enabledEventsParams: (events: string[]) => Record<string, string>;
  missingEvents: (enabled: string[] | null | undefined, required: string[]) => string[];
  payoutScheduleIssue: (account: unknown) => string | null;
  planEndpoint: (spec: unknown, existing: unknown[], url: string) => { action: string; missing?: string[]; events?: string[]; endpoint?: { id: string } };
  verifyIssues: (account: unknown, existing: unknown[], url: string) => string[];
  webhookUrl: (ref: string) => string;
};

const URL = webhookUrl("projectref");
const platform = ENDPOINTS.find((e) => !e.connect)!;
const connect = ENDPOINTS.find((e) => e.connect)!;
const OLD_PLATFORM_EVENTS = ["checkout.session.completed", "checkout.session.expired", "charge.refunded", "charge.dispute.created"];

const endpoint = (over: Record<string, unknown>) => ({ id: "we_1", url: URL, status: "enabled", application: null, enabled_events: [], ...over });

describe("required events", () => {
  it("the platform endpoint gets the settlement events (C.5)", () => {
    for (const e of ["refund.created", "refund.updated", "refund.failed", "charge.dispute.closed", "charge.dispute.funds_reinstated"]) {
      expect(PLATFORM_EVENTS).toContain(e);
    }
    for (const e of OLD_PLATFORM_EVENTS) expect(PLATFORM_EVENTS).toContain(e);
    // Nachbelastung: the off-session PaymentIntent of a top-up (D2)
    for (const e of ["payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.requires_action", "payment_intent.processing"]) {
      expect(PLATFORM_EVENTS).toContain(e);
    }
    expect(connect.events).toEqual(["account.updated"]);
    expect(URL).toBe("https://projectref.supabase.co/functions/v1/stripe-webhook");
  });

  it("missingEvents: '*' covers everything", () => {
    expect(missingEvents(["*"], PLATFORM_EVENTS)).toEqual([]);
    expect(missingEvents(null, ["a"])).toEqual(["a"]);
    expect(missingEvents(["a", "b"], ["a", "c"])).toEqual(["c"]);
  });
});

describe("planEndpoint: never recreate an existing endpoint", () => {
  it("creates a missing endpoint", () => {
    expect(planEndpoint(platform, [], URL)).toEqual({ action: "create", events: PLATFORM_EVENTS });
  });

  it("updates today's live endpoint in place with the full list (secret stays)", () => {
    const plan = planEndpoint(platform, [endpoint({ enabled_events: OLD_PLATFORM_EVENTS })], URL);
    expect(plan.action).toBe("update");
    expect(plan.endpoint!.id).toBe("we_1");
    expect(plan.missing).toEqual([
      "refund.created", "refund.updated", "refund.failed", "charge.dispute.closed", "charge.dispute.funds_reinstated",
      "payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.requires_action", "payment_intent.processing",
    ]);
    expect(plan.events!.slice(0, OLD_PLATFORM_EVENTS.length)).toEqual(OLD_PLATFORM_EVENTS);
    expect(new Set(plan.events)).toEqual(new Set(PLATFORM_EVENTS));
  });

  it("keeps extra events an admin added", () => {
    const plan = planEndpoint(platform, [endpoint({ enabled_events: ["payout.paid", ...OLD_PLATFORM_EVENTS] })], URL);
    expect(plan.events).toContain("payout.paid");
  });

  it("ok when everything is there", () => {
    expect(planEndpoint(platform, [endpoint({ enabled_events: PLATFORM_EVENTS })], URL).action).toBe("ok");
    expect(planEndpoint(platform, [endpoint({ enabled_events: ["*"] })], URL).action).toBe("ok");
  });

  it("only counts enabled endpoints of the same URL and kind", () => {
    const disabled = endpoint({ status: "disabled", enabled_events: PLATFORM_EVENTS });
    const otherUrl = endpoint({ url: "https://other.example/webhook", enabled_events: PLATFORM_EVENTS });
    const connectEp = endpoint({ id: "we_c", application: "ca_1", enabled_events: ["account.updated"] });
    expect(planEndpoint(platform, [disabled, otherUrl, connectEp], URL).action).toBe("create");
    expect(planEndpoint(connect, [disabled, otherUrl, connectEp], URL)).toMatchObject({ action: "ok" });
  });

  it("form fields carry the whole list in order", () => {
    expect(enabledEventsParams(["a", "b"])).toEqual({ "enabled_events[0]": "a", "enabled_events[1]": "b" });
  });
});

describe("--verify (read-only checklist)", () => {
  const manual = { settings: { payouts: { schedule: { interval: "manual" } } } };
  const both = [
    endpoint({ enabled_events: PLATFORM_EVENTS }),
    endpoint({ id: "we_c", application: "ca_1", enabled_events: ["account.updated"] }),
  ];

  it("passes with both endpoints and manual payouts", () => {
    expect(verifyIssues(manual, both, URL)).toEqual([]);
  });

  it("reports missing events, missing endpoints and automatic payouts (C.6)", () => {
    const issues = verifyIssues(
      { settings: { payouts: { schedule: { interval: "daily" } } } },
      [endpoint({ enabled_events: OLD_PLATFORM_EVENTS })],
      URL,
    );
    expect(issues).toHaveLength(3);
    expect(issues[0]).toMatch(/platform webhook we_1 misses: refund\.created/);
    expect(issues[1]).toMatch(/connect webhook endpoint missing/);
    expect(issues[2]).toMatch(/payout schedule is 'daily'/);
    expect(payoutScheduleIssue(null)).toMatch(/'unknown'/);
  });
});
