// Live market inputs for the agent.
// 1. The Hedera network exchange rate, published on chain and read from the public mirror node.
// 2. Coinbase spot price for HBAR/USD.
// 3. The last 24 hourly candles from Coinbase Exchange, used for the reference average and volatility.

export interface Candle {
  time: number;
  close: number;
}

export interface MarketSnapshot {
  fetchedAt: string;
  oracleUsd: number | null;
  spotUsd: number | null;
  priceUsd: number;
  hourly: Candle[];
  sources: string[];
}

const MIRROR = "https://testnet.mirrornode.hedera.com";

async function getJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`${url} returned ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

export async function fetchOraclePrice(): Promise<number | null> {
  try {
    const j = await getJson<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>(
      `${MIRROR}/api/v1/network/exchangerate`,
    );
    const { cent_equivalent, hbar_equivalent } = j.current_rate;
    if (!hbar_equivalent) return null;
    return cent_equivalent / hbar_equivalent / 100;
  } catch {
    return null;
  }
}

export async function fetchSpotPrice(): Promise<number | null> {
  try {
    const j = await getJson<{ data: { amount: string } }>("https://api.coinbase.com/v2/prices/HBAR-USD/spot");
    const v = Number(j.data.amount);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export async function fetchHourlyCandles(hours = 24): Promise<Candle[]> {
  try {
    // Coinbase Exchange candles: [time, low, high, open, close, volume], newest first.
    const rows = await getJson<number[][]>("https://api.exchange.coinbase.com/products/HBAR-USD/candles?granularity=3600");
    return rows
      .slice(0, hours)
      .map((r) => ({ time: r[0], close: r[4] }))
      .filter((c) => Number.isFinite(c.close) && c.close > 0)
      .reverse();
  } catch {
    return [];
  }
}

export async function fetchMarket(): Promise<MarketSnapshot> {
  const [oracleUsd, spotUsd, hourly] = await Promise.all([fetchOraclePrice(), fetchSpotPrice(), fetchHourlyCandles(24)]);
  const sources: string[] = [];
  if (oracleUsd) sources.push("hedera-exchange-rate");
  if (spotUsd) sources.push("coinbase-spot");
  if (hourly.length) sources.push("coinbase-hourly-candles");
  const priceUsd = spotUsd ?? oracleUsd ?? hourly.at(-1)?.close;
  if (!priceUsd) throw new Error("No live price source answered.");
  return { fetchedAt: new Date().toISOString(), oracleUsd, spotUsd, priceUsd, hourly, sources };
}
