import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INACTIVITY_LIMIT_MS, monitorInactivity, remainingInactivityTime, sessionActivityKey } from "./session-inactivity";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe("session inactivity", () => {
  let storage: MemoryStorage;
  let browser: EventTarget;
  let page: EventTarget & { visibilityState: string };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    storage = new MemoryStorage();
    browser = new EventTarget();
    page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("window", browser);
    vi.stubGlobal("document", page);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("uses the stable session ID rather than the rotating access token", () => {
    const token = (sessionId: string, version: number) =>
      `header.${btoa(JSON.stringify({ session_id: sessionId, version }))}.signature`;
    expect(sessionActivityKey(token("first", 1))).toBe(sessionActivityKey(token("first", 2)));
    expect(sessionActivityKey(token("first", 1))).not.toBe(sessionActivityKey(token("second", 1)));
    expect(() => sessionActivityKey("invalid")).toThrow();
  });

  it("retains the deadline across reloads and expires at exactly one hour", () => {
    expect(remainingInactivityTime(storage, "session")).toBe(INACTIVITY_LIMIT_MS);
    vi.advanceTimersByTime(INACTIVITY_LIMIT_MS - 1);
    expect(remainingInactivityTime(storage, "session")).toBe(1);
    vi.advanceTimersByTime(1);
    expect(remainingInactivityTime(storage, "session")).toBe(0);
    const expired = vi.fn();
    monitorInactivity("session", expired, vi.fn());
    expect(expired).toHaveBeenCalledOnce();
  });

  it("extends the deadline on user activity but not on focus or hidden activity", () => {
    const expired = vi.fn();
    const stop = monitorInactivity("session", expired, vi.fn());
    vi.advanceTimersByTime(30 * 60 * 1000);
    browser.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(30 * 60 * 1000);
    browser.dispatchEvent(new Event("focus"));
    page.visibilityState = "hidden";
    browser.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(30 * 60 * 1000);
    expect(expired).toHaveBeenCalledOnce();
    stop();
  });

  it("honors activity in another tab without treating token refresh as activity", () => {
    const expired = vi.fn();
    const stop = monitorInactivity("session", expired, vi.fn());
    vi.advanceTimersByTime(45 * 60 * 1000);
    storage.setItem("session", String(Date.now()));
    vi.advanceTimersByTime(15 * 60 * 1000);
    expect(expired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(45 * 60 * 1000);
    expect(expired).toHaveBeenCalledOnce();
    stop();
  });

  it("expires before accepting activity when a suspended timer has missed its deadline", () => {
    const expired = vi.fn();
    monitorInactivity("session", expired, vi.fn());
    vi.setSystemTime(Date.now() + INACTIVITY_LIMIT_MS);
    browser.dispatchEvent(new Event("keydown"));
    expect(expired).toHaveBeenCalledOnce();
    expect(remainingInactivityTime(storage, "session")).toBe(0);
  });

  it("reports invalid or inaccessible storage instead of silently extending a session", () => {
    storage.setItem("session", "invalid");
    const error = vi.fn();
    monitorInactivity("session", vi.fn(), error);
    expect(error).toHaveBeenCalledOnce();
    expect(() => remainingInactivityTime(storage, "session")).toThrow();
    vi.spyOn(storage, "getItem").mockImplementation(() => { throw new Error("storage unavailable"); });
    expect(() => remainingInactivityTime(storage, "session")).toThrow("storage unavailable");
  });

  it("removes activity listeners and timers on cleanup", () => {
    const expired = vi.fn();
    const stop = monitorInactivity("session", expired, vi.fn());
    stop();
    vi.advanceTimersByTime(INACTIVITY_LIMIT_MS);
    browser.dispatchEvent(new Event("keydown"));
    expect(expired).not.toHaveBeenCalled();
  });
});
