// Admin, tab "Belege": the platform balance line (review fix 19.12.2026).
// The snapshot comes from cron-payout; a stale one must not look current to
// the person paying out.
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() }, storage: { from: vi.fn() } } }));

import {
  AdminMoneyWaitsView,
  PLATFORM_MONEY_STALE_TEXT,
  platformMoneyStale,
} from "@/components/settlement/AdminMoneyWaits";
import type { AdminPlatformMoney } from "@/lib/settlement-api";

const CHECKED = "2026-12-19T15:45:00Z"; // 16:45 in Berlin
const money = (over: Partial<AdminPlatformMoney> = {}): AdminPlatformMoney => ({
  available_cents: 20000, reserved_cents: 8000, free_cents: 12000, checked_at: CHECKED, waits: [], ...over,
});
const at = (iso: string) => Date.parse(iso);

describe("admin platform balance line", () => {
  it("platformMoneyStale: older than 30 minutes, missing or unreadable", () => {
    expect(platformMoneyStale(CHECKED, at("2026-12-19T16:15:00Z"))).toBe(false);
    expect(platformMoneyStale(CHECKED, at("2026-12-19T16:15:01Z"))).toBe(true);
    expect(platformMoneyStale(null, at(CHECKED))).toBe(true);
    expect(platformMoneyStale("kaputt", at(CHECKED))).toBe(true);
  });

  it("shows the date with the time and no warning while the snapshot is fresh", () => {
    render(<MemoryRouter><AdminMoneyWaitsView money={money()} now={at("2026-12-19T16:00:00Z")} /></MemoryRouter>);
    const line = screen.getByText(/Verfügbar/);
    expect(line.textContent).toMatch(/Stand Sa\.?, 19\. Dez\.?,? 16:45 Uhr\./);
    expect(screen.queryByText(PLATFORM_MONEY_STALE_TEXT)).toBeNull();
  });

  it("warns when the snapshot is a day old", () => {
    render(<MemoryRouter><AdminMoneyWaitsView money={money()} now={at("2026-12-20T16:00:00Z")} /></MemoryRouter>);
    expect(screen.getByRole("alert").textContent).toBe(PLATFORM_MONEY_STALE_TEXT);
    expect(screen.getByText(/Verfügbar/).textContent).toMatch(/19\. Dez/);
  });

  it("warns without any snapshot", () => {
    render(<MemoryRouter><AdminMoneyWaitsView money={money({ checked_at: null, available_cents: null, reserved_cents: null, free_cents: null })} /></MemoryRouter>);
    expect(screen.getByRole("alert").textContent).toBe(PLATFORM_MONEY_STALE_TEXT);
    expect(PLATFORM_MONEY_STALE_TEXT).not.toMatch(/[—–]|\bSie\b/);
  });
});
