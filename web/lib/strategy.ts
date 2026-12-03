// Smart DCA decision engine.
// The agent compares the live HBAR price with its 24 hour average.
// - Below the average by more than the buy band: BUY, and size the purchase up as the dip gets deeper.
// - Above the average by more than the sell band: SELL part of the WUSD the vault holds.
// - Inside the bands: HOLD.
// High volatility shrinks every trade. The result is always capped by the owner's per trade cap
// and the remaining daily budget, read from the vault before the request is sent.

export type Action = "BUY" | "SELL" | "HOLD";

export interface StrategyConfig {
  baseTradeTinybar: bigint; // normal DCA size
  buyBandBps: number; // e.g. 40 means 0.40%
  sellBandBps: number;
  maxSizeMultiplier: number; // largest multiple of the base size
  sellFractionBps: number; // share of WUSD holdings sold on a sell signal
  highVolatilityBps: number; // volatility above this halves the size
}

export const DEFAULT_STRATEGY: StrategyConfig = {
  baseTradeTinybar: 200_000_000n, // 2 HBAR
  buyBandBps: 40,
  sellBandBps: 60,
  maxSizeMultiplier: 3,
  sellFractionBps: 5_000,
  highVolatilityBps: 120,
};

export interface StrategyInputs {
  priceUsd: number;
  hourlyCloses: number[];
  perTradeCapTinybar: bigint;
  dailyRemainingTinybar: bigint;
  vaultHbarTinybar: bigint;
  vaultWusdUnits: bigint; // 6 decimals
  poolReserveHbarTinybar: bigint;
  poolReserveWusdUnits: bigint;
}

export interface Decision {
  action: Action;
  side: 0 | 1;
  amountIn: bigint; // tinybar for BUY, WUSD units for SELL
  hbarValueTinybar: bigint;
  referenceUsd: number;
  deviationBps: number;
  volatilityBps: number;
  sizeMultiplier: number;
  reasoning: string;
}

export function average(xs: number[]): number {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/// Standard deviation of hourly log returns, in basis points.
export function volatilityBps(closes: number[]): number {
  if (closes.length < 3) return 0;
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const m = average(rets);
  const v = average(rets.map((r) => (r - m) ** 2));
  return Math.sqrt(v) * 10_000;
}

const hbar = (t: bigint) => (Number(t) / 1e8).toFixed(2);
const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;

export function decide(input: StrategyInputs, cfg: StrategyConfig = DEFAULT_STRATEGY): Decision {
  const closes = input.hourlyCloses.length ? input.hourlyCloses : [input.priceUsd];
  const referenceUsd = average(closes);
  const deviationBps = referenceUsd > 0 ? ((input.priceUsd - referenceUsd) / referenceUsd) * 10_000 : 0;
  const vol = volatilityBps(closes);

  let action: Action = "HOLD";
  let multiplier = 1;
  if (deviationBps <= -cfg.buyBandBps) {
    action = "BUY";
    multiplier = Math.min(cfg.maxSizeMultiplier, 1 + Math.abs(deviationBps) / cfg.buyBandBps / 2);
  } else if (deviationBps >= cfg.sellBandBps) {
    action = "SELL";
    multiplier = Math.min(cfg.maxSizeMultiplier, 1 + deviationBps / cfg.sellBandBps / 2);
  }
  const volDamp = vol > cfg.highVolatilityBps ? 0.5 : 1;

  const position =
    deviationBps < 0
      ? `${pct(Math.abs(deviationBps))} below`
      : `${pct(deviationBps)} above`;
  const base = `HBAR trades at $${input.priceUsd.toFixed(5)}, ${position} its 24 hour average of $${referenceUsd.toFixed(5)}. Hourly volatility is ${pct(vol)}.`;

  if (action === "HOLD") {
    return {
      action,
      side: 0,
      amountIn: 0n,
      hbarValueTinybar: 0n,
      referenceUsd,
      deviationBps,
      volatilityBps: vol,
      sizeMultiplier: 0,
      reasoning: `${base} The price is inside my bands of ${pct(cfg.buyBandBps)} down and ${pct(cfg.sellBandBps)} up, so I hold and wait for a better entry.`,
    };
  }

  // Desired HBAR value of the trade before caps.
  let desiredHbar = BigInt(Math.round(Number(cfg.baseTradeTinybar) * multiplier * volDamp));

  if (action === "SELL") {
    const heldValueHbar =
      input.poolReserveWusdUnits > 0n
        ? (input.vaultWusdUnits * input.poolReserveHbarTinybar) / input.poolReserveWusdUnits
        : 0n;
    const fraction = (heldValueHbar * BigInt(cfg.sellFractionBps)) / 10_000n;
    if (fraction === 0n) {
      return {
        action: "HOLD",
        side: 1,
        amountIn: 0n,
        hbarValueTinybar: 0n,
        referenceUsd,
        deviationBps,
        volatilityBps: vol,
        sizeMultiplier: 0,
        reasoning: `${base} The price is above my sell band, but the vault holds no WUSD to sell, so I hold.`,
      };
    }
    if (desiredHbar > fraction) desiredHbar = fraction;
  }

  const limits: string[] = [];
  let sized = desiredHbar;
  if (sized > input.perTradeCapTinybar) {
    sized = input.perTradeCapTinybar;
    limits.push(`the per trade cap of ${hbar(input.perTradeCapTinybar)} HBAR`);
  }
  if (sized > input.dailyRemainingTinybar) {
    sized = input.dailyRemainingTinybar;
    limits.push(`the remaining daily budget of ${hbar(input.dailyRemainingTinybar)} HBAR`);
  }
  if (action === "BUY" && sized > input.vaultHbarTinybar) {
    sized = input.vaultHbarTinybar;
    limits.push(`the vault balance of ${hbar(input.vaultHbarTinybar)} HBAR`);
  }

  const volNote = volDamp < 1 ? " Volatility is high, so I halve the size." : "";
  const limitNote = limits.length ? ` I trimmed it to ${limits.join(" and ")}.` : "";

  if (action === "BUY") {
    return {
      action,
      side: 0,
      amountIn: sized,
      hbarValueTinybar: sized,
      referenceUsd,
      deviationBps,
      volatilityBps: vol,
      sizeMultiplier: multiplier * volDamp,
      reasoning: `${base} The dip is deeper than my buy band, so I buy ${hbar(sized)} HBAR of WUSD, ${multiplier.toFixed(2)} times my base size.${volNote}${limitNote}`,
    };
  }

  const wusdIn =
    input.poolReserveHbarTinybar > 0n ? (sized * input.poolReserveWusdUnits) / input.poolReserveHbarTinybar : 0n;
  return {
    action,
    side: 1,
    amountIn: wusdIn,
    hbarValueTinybar: sized,
    referenceUsd,
    deviationBps,
    volatilityBps: vol,
    sizeMultiplier: multiplier * volDamp,
    reasoning: `${base} The price is above my sell band, so I sell WUSD worth ${hbar(sized)} HBAR back into HBAR.${volNote}${limitNote}`,
  };
}
