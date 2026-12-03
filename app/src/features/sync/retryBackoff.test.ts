import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RETRY_MAX_DELAY_MS,
  clearRetry,
  getRetryEntry,
  isRetryDue,
  photoRetryKey,
  recordRetryFailure,
  resetAllRetries,
  retryDelayMs,
} from "./retryBackoff";

const SCOPE = "trip-1";
const T0 = Date.parse("2026-07-19T12:00:00.000Z");

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("retryDelayMs", () => {
  it("duplica desde 20 s y topa en 15 min", () => {
    expect(retryDelayMs(0)).toBe(0);
    expect(retryDelayMs(1)).toBe(20_000);
    expect(retryDelayMs(2)).toBe(40_000);
    expect(retryDelayMs(3)).toBe(80_000);
    expect(retryDelayMs(6)).toBe(640_000);
    expect(retryDelayMs(7)).toBe(RETRY_MAX_DELAY_MS);
    expect(retryDelayMs(500)).toBe(RETRY_MAX_DELAY_MS);
  });
});

describe("esperas persistidas por foto/viaje", () => {
  it("sin fallos siempre se puede intentar", () => {
    expect(isRetryDue(SCOPE, photoRetryKey("p1"))).toBe(true);
  });

  it("cada fallo agenda el próximo intento y se persiste en localStorage", () => {
    const key = photoRetryKey("p1");
    recordRetryFailure(SCOPE, key);
    expect(isRetryDue(SCOPE, key)).toBe(false);
    vi.setSystemTime(T0 + 19_999);
    expect(isRetryDue(SCOPE, key)).toBe(false);
    vi.setSystemTime(T0 + 20_000);
    expect(isRetryDue(SCOPE, key)).toBe(true);

    recordRetryFailure(SCOPE, key);
    expect(getRetryEntry(SCOPE, key)).toEqual({ failures: 2, nextRetryAt: T0 + 20_000 + 40_000 });
    expect(window.localStorage.getItem(`alaia:sync-backoff:${SCOPE}`)).toContain("photo:p1");
  });

  it("cada foto tiene su propia espera", () => {
    recordRetryFailure(SCOPE, photoRetryKey("p1"));
    expect(isRetryDue(SCOPE, photoRetryKey("p2"))).toBe(true);
  });

  it("un éxito limpia la espera; volver online limpia todo el scope", () => {
    recordRetryFailure(SCOPE, photoRetryKey("p1"));
    recordRetryFailure(SCOPE, photoRetryKey("p2"));
    clearRetry(SCOPE, photoRetryKey("p1"));
    expect(getRetryEntry(SCOPE, photoRetryKey("p1"))).toBeNull();
    expect(getRetryEntry(SCOPE, photoRetryKey("p2"))).not.toBeNull();
    resetAllRetries(SCOPE);
    expect(isRetryDue(SCOPE, photoRetryKey("p2"))).toBe(true);
    expect(window.localStorage.getItem(`alaia:sync-backoff:${SCOPE}`)).toBeNull();
  });

  it("tolera storage corrupto", () => {
    window.localStorage.setItem(`alaia:sync-backoff:${SCOPE}`, "{ no json");
    expect(isRetryDue(SCOPE, "sync")).toBe(true);
  });
});
