"use client";
import { useEffect, useState } from "react";
import { pct } from "@/lib/format";

interface StateResp {
  ok: boolean;
  vault: null | { executedTrades: number; rejectedTrades: number; dailyRemaining: string; dailyBudget: string };
  market: { priceUsd: number; oracleUsd: number | null; hourly: { time: number; close: number }[] };
  preview: { action: string; reasoning: string; deviationBps: number };
}

export function Sparkline({ points, height = 120 }: { points: number[]; height?: number }) {
  if (points.length < 2) return <div className="dim" style={{ height }}>Loading price history</div>;
  const w = 400;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const avg = points.reduce((a, b) => a + b, 0) / points.length;
  const xy = points.map((p, i) => [(i / (points.length - 1)) * w, height - 10 - ((p - min) / span) * (height - 20)]);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const avgY = height - 10 - ((avg - min) / span) * (height - 20);
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="chart" preserveAspectRatio="none" role="img" aria-label="HBAR price over the last 24 hours">
      <defs>
        <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2ef2c4" stopOpacity="0.35" />
          <stop offset="1" stopColor="#2ef2c4" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="line" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#2ef2c4" />
          <stop offset="1" stopColor="#a45cff" />
        </linearGradient>
      </defs>
      <path d={`${d} L${w},${height} L0,${height} Z`} fill="url(#area)" />
      <line x1="0" x2={w} y1={avgY} y2={avgY} stroke="#ffc857" strokeDasharray="5 6" strokeWidth="1.5" />
      <path d={d} fill="none" stroke="url(#line)" strokeWidth="3" strokeLinejoin="round" />
      <circle cx={xy.at(-1)![0]} cy={xy.at(-1)![1]} r="5" fill="#ff5cc8" stroke="#fff" strokeWidth="2" />
    </svg>
  );
}

export function HeroPanel() {
  const [s, setS] = useState<StateResp | null>(null);
  useEffect(() => {
    fetch("/api/state")
      .then((r) => r.json())
      .then(setS)
      .catch(() => setS(null));
  }, []);
  const action = s?.preview.action ?? "…";
  const tone = action === "BUY" ? "ok" : action === "SELL" ? "pending" : "hold";
  return (
    <div className="card glow-mint" style={{ padding: 24 }}>
      <div className="spread">
        <div>
          <div className="dim" style={{ fontSize: 13, fontWeight: 600 }}>HBAR / USD · live</div>
          <div className="display" style={{ fontSize: 36, fontWeight: 700 }}>
            {s ? `$${s.market.priceUsd.toFixed(5)}` : "…"}
          </div>
        </div>
        <span className={`badge ${tone}`}>Agent view: {action}</span>
      </div>
      <Sparkline points={s?.market.hourly.map((c) => c.close) ?? []} />
      <div className="row dim" style={{ fontSize: 12.5, justifyContent: "space-between" }}>
        <span>Last 24 hours, hourly closes</span>
        <span style={{ color: "var(--gold)" }}>Yellow line: 24 hour average</span>
      </div>
      <p className="muted" style={{ fontSize: 14.5, marginBottom: 0 }}>
        {s ? s.preview.reasoning : "Reading live prices from the Hedera exchange rate and Coinbase."}
      </p>
      {s && (
        <div className="grid g3" style={{ marginTop: 16 }}>
          <div className="stat">
            <div className="label">Deviation</div>
            <div className="value" style={{ fontSize: 20 }}>{pct(s.preview.deviationBps)}</div>
          </div>
          <div className="stat">
            <div className="label">Executed</div>
            <div className="value" style={{ fontSize: 20 }}>{s.vault ? s.vault.executedTrades : "Soon"}</div>
          </div>
          <div className="stat">
            <div className="label">Blocked</div>
            <div className="value" style={{ fontSize: 20 }}>{s.vault ? s.vault.rejectedTrades : "Soon"}</div>
          </div>
        </div>
      )}
    </div>
  );
}
