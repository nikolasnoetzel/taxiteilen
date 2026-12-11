import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMinDelay } from "@/hooks/use-min-delay";

const MIN = 2500;

type Props = { done: boolean; started: boolean };

function setup(initial: Props) {
  return renderHook(({ done, started }: Props) => useMinDelay(done, started, MIN), { initialProps: initial });
}

/** Advance the fake clock (Date.now included) and flush the resulting renders. */
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useMinDelay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds a result that is already there for the full minimum, from the start", () => {
    const { result } = setup({ done: true, started: true });
    expect(result.current).toBe(false); // first render: never flashes
    advance(MIN - 1);
    expect(result.current).toBe(false);
    advance(1);
    expect(result.current).toBe(true);
  });

  it("measures from the start, not from when the result arrives", () => {
    const { result, rerender } = setup({ done: false, started: true });
    advance(1000);
    rerender({ done: true, started: true }); // activation after 1 s
    expect(result.current).toBe(false);
    advance(MIN - 1000 - 1);
    expect(result.current).toBe(false);
    advance(1); // 2.5 s after the start, not 2.5 s after the result
    expect(result.current).toBe(true);
  });

  it("shows a late result at once, without an extra wait", () => {
    const { result, rerender } = setup({ done: false, started: true });
    advance(MIN + 4000);
    expect(result.current).toBe(false);
    rerender({ done: true, started: true });
    expect(result.current).toBe(true);
  });

  it("never reports done while the result is missing", () => {
    const { result } = setup({ done: false, started: true });
    advance(60_000);
    expect(result.current).toBe(false);
  });

  it("stays false before the waiting state has started", () => {
    const { result, rerender } = setup({ done: true, started: false });
    advance(MIN * 4);
    expect(result.current).toBe(false);
    // The clock starts now, not at mount
    rerender({ done: true, started: true });
    expect(result.current).toBe(false);
    advance(MIN - 1);
    expect(result.current).toBe(false);
    advance(1);
    expect(result.current).toBe(true);
  });

  it("follows the result back to false (it does not latch)", () => {
    const { result, rerender } = setup({ done: true, started: true });
    advance(MIN);
    expect(result.current).toBe(true);
    rerender({ done: false, started: true });
    expect(result.current).toBe(false);
  });

  it("restarts the clock when the waiting state starts again", () => {
    const { result, rerender } = setup({ done: true, started: true });
    advance(MIN);
    expect(result.current).toBe(true);
    rerender({ done: true, started: false });
    expect(result.current).toBe(false);
    rerender({ done: true, started: true });
    expect(result.current).toBe(false);
    advance(MIN);
    expect(result.current).toBe(true);
  });

  it("clears its timer on unmount", () => {
    const { unmount } = setup({ done: true, started: true });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
