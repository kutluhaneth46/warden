"use client";
import { useEffect, useState } from "react";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { short } from "@/lib/format";
import { hashscan } from "@/lib/config";

interface Record_ {
  sequence: number;
  consensusTimestamp: string;
  decisionId: string;
  time: string;
  type: string;
  reasoning?: string;
  inputs?: { priceUsd?: number; referenceUsd?: number; deviationBps?: number; volatilityBps?: number; oracleUsd?: number | null };
  decision?: { action?: string; amountIn?: string; side?: string; proposalId?: string; hbarValueTinybar?: string };
  agent?: string;
  result?: { outcome?: string; reason?: string; proposalId?: string | null; txHash?: string | null };
  hcsTransactionId?: string | null;
}

function consensusToDate(ts: string) {
  const s = Number(ts.split(".")[0]);
  return new Date(s * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

const ACTION_LABELS: Record<string, string> = {
  BUY: "Buy",
  SELL: "Sell",
  HOLD: "Hold",
  APPROVE_PROPOSAL: "Approve proposal",
  REJECT_PROPOSAL: "Reject proposal",
  SET_POLICY: "Update mandate",
  SET_PAUSED: "Pause or resume",
};

function actionLabel(a: string) {
  return ACTION_LABELS[a] ?? a;
}

function accent(r: Record_) {
  const o = r.result?.outcome ?? "";
  if (o === "executed" || o === "agent_resumed") return "var(--mint)";
  if (o === "rejected" || o === "rejected_by_owner" || o === "approved_but_not_executed" || o === "agent_paused") return "var(--red)";
  if (o === "pending_owner_approval") return "var(--gold)";
  return "var(--violet)";
}

function size(r: Record_) {
  if (r.type === "owner_action") {
    if (r.decision?.hbarValueTinybar) return `Worth ${(Number(r.decision.hbarValueTinybar) / 1e8).toFixed(2)} HBAR`;
    return "";
  }
  const amt = r.decision?.amountIn;
  if (!amt || amt === "0") return "";
  if (r.decision?.side === "sell_wusd_for_hbar") return `Sold ${(Number(amt) / 1e6).toFixed(4)} WUSD`;
  return `Bought with ${(Number(amt) / 1e8).toFixed(2)} HBAR`;
}

export function AuditTrail() {
  const [topic, setTopic] = useState<string | null>(null);
  const [records, setRecords] = useState<Record_[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const load = () =>
      fetch("/api/audit", { cache: "no-store" })
        .then((r) => r.json())
        .then((r) => {
          setTopic(r.topicId);
          setRecords(r.records ?? []);
          setLoaded(true);
        })
        .catch(() => setLoaded(true));
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  const counts = records.reduce(
    (acc, r) => {
      const o = r.result?.outcome ?? "";
      if (o === "executed") acc.executed++;
      else if (o === "rejected") acc.rejected++;
      else if (o === "pending_owner_approval") acc.pending++;
      else if (o === "hold") acc.hold++;
      return acc;
    },
    { executed: 0, rejected: 0, pending: 0, hold: 0 },
  );

  return (
    <>
      <div className="wrap page-head">
        <div className="kicker">HCS audit trail</div>
        <h1 className="display">Every decision, in order, on Hedera Consensus Service</h1>
        <p className="lead">
          After each cycle the agent writes one JSON record to its HCS topic: the prices it saw, the mandate it read,
          what it decided, why, and what the vault did. Every signed owner action, such as approving a large trade,
          changing the mandate or pausing the agent, is recorded on the same topic. The network orders and timestamps every message, so the history
          cannot be edited or reordered afterwards.
        </p>
        {topic && (
          <div className="row" style={{ marginTop: 10 }}>
            <span className="badge info mono">Topic {topic}</span>
            <a className="btn ghost small" href={hashscan.topic(topic)} target="_blank" rel="noreferrer">
              Open topic on HashScan
            </a>
          </div>
        )}
      </div>

      <div className="wrap grid g4" style={{ marginTop: 16 }}>
        <div className="stat"><div className="label">Executed trades</div><div className="value" style={{ color: "var(--mint)" }}>{counts.executed}</div></div>
        <div className="stat"><div className="label">Blocked by vault</div><div className="value" style={{ color: "var(--red)" }}>{counts.rejected}</div></div>
        <div className="stat"><div className="label">Sent for owner approval</div><div className="value" style={{ color: "var(--gold)" }}>{counts.pending}</div></div>
        <div className="stat"><div className="label">Hold decisions</div><div className="value" style={{ color: "#c9a8ff" }}>{counts.hold}</div></div>
      </div>

      <div className="wrap" style={{ marginTop: 22 }}>
        {loaded && records.length === 0 && (
          <div className="notice">No audit records yet. Run the agent from the agent console and its decisions will appear here.</div>
        )}
        <div className="grid" style={{ gap: 14 }}>
          {records.map((r) => (
            <div
              key={r.sequence}
              className="card"
              style={{ padding: 18, borderLeft: `4px solid ${accent(r)}` }}
            >
              <div className="spread">
                <div className="row">
                  <span className="badge info mono">#{r.sequence}</span>
                  <span className={`badge ${r.type === "owner_action" ? "hold" : "info"}`}>
                    {r.type === "owner_action" ? "Owner action" : "Agent decision"}
                  </span>
                  <span className={`badge ${r.decision?.action === "BUY" ? "ok" : r.decision?.action === "SELL" ? "pending" : "hold"}`}>
                    {actionLabel(r.decision?.action ?? r.type)}
                  </span>
                  <OutcomeBadge outcome={r.result?.outcome} />
                  {r.result?.reason && r.result.reason !== "ok" && <span className="badge bad">{r.result.reason}</span>}
                </div>
                <span className="dim" style={{ fontSize: 13 }}>{consensusToDate(r.consensusTimestamp)}</span>
              </div>
              {r.reasoning && <p style={{ margin: "12px 0 10px", lineHeight: 1.6, fontSize: 15.5 }}>{r.reasoning}</p>}
              <div className="row dim" style={{ fontSize: 13, gap: 14 }}>
                {r.inputs?.priceUsd != null && <span>Price ${r.inputs.priceUsd.toFixed(5)}</span>}
                {r.inputs?.referenceUsd != null && <span>24h average ${r.inputs.referenceUsd.toFixed(5)}</span>}
                {size(r) && <span>{size(r)}</span>}
                {r.decision?.proposalId && <span>Proposal #{r.decision.proposalId}</span>}
                {r.decisionId && <span className="mono">Decision {short(r.decisionId, 5)}</span>}
                {r.result?.txHash && (
                  <a href={hashscan.tx(r.result.txHash)} target="_blank" rel="noreferrer">
                    {r.type === "owner_action" ? "Owner transaction" : "Vault transaction"}
                  </a>
                )}
                {r.hcsTransactionId && (
                  <a href={hashscan.tx(r.hcsTransactionId)} target="_blank" rel="noreferrer">
                    HCS record
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
