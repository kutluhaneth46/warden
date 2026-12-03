export const hbar = (tinybar: string | bigint | number, digits = 2) => {
  const n = Number(tinybar) / 1e8;
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
export const wusd = (units: string | bigint | number, digits = 4) => {
  const n = Number(units) / 1e6;
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
export const short = (a?: string | null, n = 6) => (a ? (a.length > n * 2 + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a) : "");
export const pct = (bps: number, digits = 2) => `${(bps / 100).toFixed(digits)}%`;
export const when = (unixSeconds: number) =>
  new Date(unixSeconds * 1000).toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC";
