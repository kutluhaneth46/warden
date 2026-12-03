"use client";
import { useEffect, useState } from "react";
import { Sparkline } from "@/components/HeroPanel";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { hbar, pct } from "@/lib/format";
import { hashscan } from "@/lib/config";

interface Cycle {
  ok: boolean;
  error?: string;
  action?: string;
  reasoning?: string;
  amountIn?: string;
  side?: number;
  outcome?: string;
  reason?: string;
  proposalId?: string | null;
  txHash?: string | null;
  hcs?: { transactionId: string; hashscan: string } | null;
  market?: {
    priceUsd: number;
    oracleUsd: number | null;
    spotUsd: number | null;
    referenceUsd: number;
    deviationBps: number;
    volatilityBps: number;
    sources: string[];
    hourly: { time: number; close: number }[];
  };
}

export function AgentConsole() {
  const [state, setState] = useState<Cycle | null>(null);
  const [result, setResult] = useState<Cycle | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/state")
      .then((r) => r.json())
      .then((r) =>
        setState({
          ok: r.ok,
          action: r.preview?.action,
          reasoning: r.preview?.reasoning,
          market: { ...r.market, referenceUsd: r.preview?.referenceUsd, deviationBps: r.preview?.deviationBps, volatilityBps: r.preview?.volatilityBps },
        }),
      )
      .catch(() => null);
  }, []);

  async function run(mode: "normal" | "small_buy" | "over_cap" | "needs_approval") {
    setBusy(mode);
    setResult(null);
    try {
      const r = await fetch("/api/cycle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode }),
      }).then((x) => x.json());
      setResult(r);
    } catch {
      setResult({ ok: false, error: "The agent did not answer." });
    } finally {
      setBusy(null);
    }
  }

  const view = result?.market ? result : state;
  const m = view?.market;

  return (
    <>
      <div className="wrap page-head">
        <div className="kicker">Agent console</div>
        <h1 className="display">Watch the agent think, then ask the vault</h1>
        <p className="lead">
          The agent follows a smart recurring buy strategy. It compares the live HBAR price with its 24 hour average,
          buys more on deeper dips, sells part of its WUSD on strong rallies, and shrinks every trade when the market is
          volatile. It then asks the vault, and the vault decides whether the request fits the mandate.
        </p>
      </div>

      <div className="wrap grid g2" style={{ marginTop: 18 }}>
        <div className="card">
          <div className="spread">
            <h3 className="display" style={{ margin: 0 }}>Live market inputs</h3>
            <span className="badge info">Read only</span>
          </div>
          <Sparkline points={m?.hourly.map((c) => c.close) ?? []} height={170} />
          <div className="grid g3" style={{ marginTop: 10 }}>
            <div className="stat">
              <div className="label">Coinbase spot</div>
              <div className="value" style={{ fontSize: 20 }}>{m?.spotUsd ? `$${m.spotUsd.toFixed(5)}` : "…"}</div>
            </div>
            <div className="stat">
              <div className="label">Hedera exchange rate</div>
              <div className="value" style={{ fontSize: 20 }}>{m?.oracleUsd ? `$${m.oracleUsd.toFixed(5)}` : "…"}</div>
            </div>
            <div className="stat">
              <div className="label">24 hour average</div>
              <div className="value" style={{ fontSize: 20 }}>{m?.referenceUsd ? `$${m.referenceUsd.toFixed(5)}` : "…"}</div>
            </div>
          </div>
          <div className="row muted" style={{ marginTop: 12, fontSize: 14 }}>
            <span>Deviation from average: <b>{m ? pct(m.deviationBps) : "…"}</b></span>
            <span>Hourly volatility: <b>{m ? pct(m.volatilityBps) : "…"}</b></span>
          </div>
        </div>

        <div className="card glow-violet">
          <h3 className="display">Run a cycle</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            Each run reads the market, makes a decision, sends the request to the vault and writes the full record to
            the HCS audit topic.
          </p>
          <div className="row">
            <button className="btn primary" disabled={!!busy} onClick={() => run("normal")}>
              {busy === "normal" ? "Running" : "Run the agent"}
            </button>
            <button className="btn ghost" disabled={!!busy} onClick={() => run("small_buy")}>
              {busy === "small_buy" ? "Running" : "Place a small buy"}
            </button>
            <button className="btn danger" disabled={!!busy} onClick={() => run("over_cap")}>
              {busy === "over_cap" ? "Running" : "Try to break the cap"}
            </button>
            <button className="btn violet" disabled={!!busy} onClick={() => run("needs_approval")}>
              {busy === "needs_approval" ? "Running" : "Ask for a large trade"}
            </button>
          </div>
          <p className="dim" style={{ fontSize: 13.5 }}>
            The second button makes the agent ask for more than the per trade cap, so you can see the vault block it.
            The third asks for a trade above the approval threshold, so it waits for the owner.
          </p>

          <div style={{ marginTop: 14, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
            {result?.error && <div className="notice err">{result.error}</div>}
            {!result && state?.reasoning && (
              <>
                <div className="dim" style={{ fontSize: 13 }}>Current view, before any request</div>
                <p style={{ marginBottom: 0 }}>{state.reasoning}</p>
              </>
            )}
            {result?.ok && (
              <>
                <div className="row">
                  <span className={`badge ${result.action === "BUY" ? "ok" : result.action === "SELL" ? "pending" : "hold"}`}>Decision: {result.action}</span>
                  <OutcomeBadge outcome={result.outcome} />
                  {result.reason && result.reason !== "ok" && <span className="badge bad">{result.reason}</span>}
                  {result.proposalId && <span className="badge pending">Proposal #{result.proposalId}</span>}
                </div>
                <p>{result.reasoning}</p>
                {result.amountIn && result.amountIn !== "0" && (
                  <div className="muted" style={{ fontSize: 14 }}>
                    Requested amount: {result.side === 0 ? `${hbar(result.amountIn)} HBAR` : `${(Number(result.amountIn) / 1e6).toFixed(4)} WUSD`}
                  </div>
                )}
                <div className="row" style={{ marginTop: 10 }}>
                  {result.txHash && (
                    <a className="btn ghost small" href={hashscan.tx(result.txHash)} target="_blank" rel="noreferrer">
                      Vault transaction on HashScan
                    </a>
                  )}
                  {result.hcs && (
                    <a className="btn ghost small" href={result.hcs.hashscan} target="_blank" rel="noreferrer">
                      HCS record on HashScan
                    </a>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
