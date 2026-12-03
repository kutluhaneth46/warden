import { describe, it, expect } from "vitest";
import { decide, volatilityBps, DEFAULT_STRATEGY } from "../src/strategy.js";

const HBAR = 100_000_000n;
const base = {
  perTradeCapTinybar: 20n * HBAR,
  dailyRemainingTinybar: 50n * HBAR,
  vaultHbarTinybar: 300n * HBAR,
  vaultWusdUnits: 0n,
  poolReserveHbarTinybar: 2000n * HBAR,
  poolReserveWusdUnits: 100_000_000n, // 100 WUSD
};
const flat = Array.from({ length: 24 }, () => 0.05);

describe("smart DCA strategy", () => {
  it("holds inside the bands", () => {
    const d = decide({ ...base, priceUsd: 0.0501, hourlyCloses: flat });
    expect(d.action).toBe("HOLD");
  });

  it("buys on a dip and sizes up with depth", () => {
    const small = decide({ ...base, priceUsd: 0.0497, hourlyCloses: flat });
    const deep = decide({ ...base, priceUsd: 0.0485, hourlyCloses: flat });
    expect(small.action).toBe("BUY");
    expect(deep.action).toBe("BUY");
    expect(deep.amountIn).toBeGreaterThan(small.amountIn);
  });

  it("never exceeds the per trade cap", () => {
    const d = decide({ ...base, perTradeCapTinybar: 1n * HBAR, priceUsd: 0.04, hourlyCloses: flat });
    expect(d.action).toBe("BUY");
    expect(d.amountIn).toBeLessThanOrEqual(1n * HBAR);
  });

  it("never exceeds the remaining daily budget", () => {
    const d = decide({ ...base, dailyRemainingTinybar: 0n, priceUsd: 0.04, hourlyCloses: flat });
    expect(d.amountIn).toBe(0n);
  });

  it("sells only when it holds WUSD", () => {
    const none = decide({ ...base, priceUsd: 0.052, hourlyCloses: flat });
    expect(none.action).toBe("HOLD");
    const held = decide({ ...base, vaultWusdUnits: 10_000_000n, priceUsd: 0.052, hourlyCloses: flat });
    expect(held.action).toBe("SELL");
    expect(held.side).toBe(1);
    expect(held.amountIn).toBeGreaterThan(0n);
  });

  it("shrinks size when volatility is high", () => {
    const calm = decide({ ...base, priceUsd: 0.0497, hourlyCloses: flat });
    const noisy = flat.map((c, i) => c * (i % 2 ? 1.03 : 0.97));
    const choppy = decide({ ...base, priceUsd: 0.0497 * 0.99, hourlyCloses: noisy });
    expect(volatilityBps(noisy)).toBeGreaterThan(DEFAULT_STRATEGY.highVolatilityBps);
    expect(choppy.amountIn).toBeLessThan(calm.amountIn * 2n);
  });
});
