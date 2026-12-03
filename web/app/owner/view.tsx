"use client";
import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";
import { hbar, short, when } from "@/lib/format";
import { hashscan } from "@/lib/config";
import {
  OWNER_ACTIONS,
  clearOwnerKey,
  encodeParams,
  loadOwnerKey,
  ownerAddress,
  saveOwnerKey,
  signOwnerAction,
} from "@/lib/owner-sign";

interface Vault {
  deployed: boolean;
  owner: string;
  agent: string;
  auditTopicId: string;
  perTradeCap: string;
  dailyBudget: string;
  approvalThreshold: string;
  expiry: number;
  maxSlippageBps: number;
  paused: boolean;
  dailyRemaining: string;
  vaultHbar: string;
  vaultWusd: string;
  executedTrades: number;
  rejectedTrades: number;
  proposals: { id: number; createdAt: number; side: number; status: number; amountIn: string; hbarValue: string }[];
}

const toTinybar = (hbarStr: string) => BigInt(Math.round(Number(hbarStr) * 1e8)).toString();
const fromTinybar = (t: string) => (Number(t) / 1e8).toString();

export function OwnerConsole() {
  const [vault, setVault] = useState<Vault | null>(null);
  const [actionsAddr, setActionsAddr] = useState<string>("");
  const [pk, setPk] = useState<string>("");
  const [me, setMe] = useState<string | null>(null);
  const [form, setForm] = useState({ cap: "", daily: "", threshold: "", slippage: "100" });
  const [msg, setMsg] = useState<{ kind: "ok" | "err" | "info"; text: string; hash?: string; hcs?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await fetch("/api/state", { cache: "no-store" }).then((x) => x.json());
    if (r.vault) {
      setVault(r.vault);
      setForm((f) =>
        f.cap
          ? f
          : {
              cap: fromTinybar(r.vault.perTradeCap),
              daily: fromTinybar(r.vault.dailyBudget),
              threshold: fromTinybar(r.vault.approvalThreshold),
              slippage: String(r.vault.maxSlippageBps),
            },
      );
    }
    const c = await fetch("/api/config").then((x) => x.json()).catch(() => null);
    if (c?.actions) setActionsAddr(c.actions);
  }, []);

  useEffect(() => {
    refresh();
    const k = loadOwnerKey();
    if (k) {
      setPk(k);
      setMe(ownerAddress(k));
    }
  }, [refresh]);

  const isOwner = !!me && !!vault && me.toLowerCase() === vault.owner.toLowerCase();

  async function submit(action: number, p: Record<string, string | boolean>) {
    if (!pk || !actionsAddr) {
      setMsg({ kind: "err", text: "Load the owner key first." });
      return;
    }
    setBusy(true);
    setMsg({ kind: "info", text: "Signing in your browser and sending to Hedera testnet" });
    try {
      const signed = await signOwnerAction({ pk, actionsContract: actionsAddr as Address, action, params: encodeParams(action, p) });
      const r = await fetch("/api/owner-action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(signed),
      }).then((x) => x.json());
      if (r.ok) {
        setMsg({
          kind: "ok",
          text: r.hcs ? "Confirmed on Hedera testnet and recorded on the HCS audit topic." : "Confirmed on Hedera testnet.",
          hash: r.hash,
          hcs: r.hcs?.hashscan ?? null,
        });
        await refresh();
      } else {
        setMsg({ kind: "err", text: r.error ?? "The action failed." });
      }
    } catch (e) {
      setMsg({ kind: "err", text: e instanceof Error ? e.message.split("\n")[0] : "Signing failed." });
    } finally {
      setBusy(false);
    }
  }

  const used = vault ? Math.max(0, Number(vault.dailyBudget) - Number(vault.dailyRemaining)) : 0;
  const usedPct = vault && Number(vault.dailyBudget) > 0 ? (used / Number(vault.dailyBudget)) * 100 : 0;
  const pending = vault?.proposals.filter((p) => p.status === 0) ?? [];

  return (
    <>
      <div className="wrap page-head">
        <div className="kicker">Owner console</div>
        <h1 className="display">Set the mandate. Keep the keys.</h1>
        <p className="lead">
          The mandate lives in the vault contract. Change the caps, pause the agent or approve a large trade by signing
          in your browser. The relay only pays the network fee and cannot change what you signed.
        </p>
      </div>

      <div className="wrap grid g4" style={{ marginTop: 20 }}>
        <div className="stat">
          <div className="label">Vault HBAR</div>
          <div className="value">{vault ? hbar(vault.vaultHbar) : "…"}</div>
          <div className="sub">Held by the contract, never by the agent</div>
        </div>
        <div className="stat">
          <div className="label">Vault WUSD</div>
          <div className="value">{vault ? (Number(vault.vaultWusd) / 1e6).toFixed(4) : "…"}</div>
          <div className="sub">Bought by the agent on the exchange</div>
        </div>
        <div className="stat">
          <div className="label">Daily budget used</div>
          <div className="value">{vault ? `${usedPct.toFixed(0)}%` : "…"}</div>
          <div className="meter" style={{ marginTop: 8 }}>
            <span style={{ width: `${Math.min(100, usedPct)}%` }} />
          </div>
        </div>
        <div className="stat">
          <div className="label">Agent status</div>
          <div className="value" style={{ fontSize: 22 }}>
            {vault ? (vault.paused ? <span className="badge bad">Paused</span> : <span className="badge ok">Active</span>) : "…"}
          </div>
          <div className="sub">{vault ? `${vault.executedTrades} executed · ${vault.rejectedTrades} blocked` : ""}</div>
        </div>
      </div>

      {!vault && (
        <div className="wrap" style={{ marginTop: 18 }}>
          <div className="notice">The contracts are not deployed on Hedera testnet yet. The console fills in as soon as they are.</div>
        </div>
      )}

      <div className="wrap grid g2" style={{ marginTop: 22 }}>
        <div className="card">
          <h3 className="display">Owner key</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            Paste the owner private key for this testnet demo. It stays in this browser tab only, signs locally, and is
            cleared when you close the tab.
          </p>
          <input
            className="f mono"
            type="password"
            placeholder="0x…"
            value={pk}
            onChange={(e) => setPk(e.target.value)}
            autoComplete="new-password"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            data-1p-ignore="true"
            data-lpignore="true"
          />
          <div className="row" style={{ marginTop: 12 }}>
            <button
              className="btn primary small"
              onClick={() => {
                saveOwnerKey(pk);
                setMe(ownerAddress(pk));
              }}
            >
              Use this key
            </button>
            <button
              className="btn ghost small"
              onClick={() => {
                clearOwnerKey();
                setPk("");
                setMe(null);
              }}
            >
              Forget key
            </button>
            {me && (
              <span className={`badge ${isOwner ? "ok" : "bad"}`}>
                {short(me)} {isOwner ? "is the owner" : "is not the owner"}
              </span>
            )}
          </div>
        </div>

        <div className="card glow-mint">
          <h3 className="display">Mandate</h3>
          <div className="grid g2">
            <div>
              <label className="f">Per trade cap (HBAR)</label>
              <input className="f" value={form.cap} onChange={(e) => setForm({ ...form, cap: e.target.value })} />
            </div>
            <div>
              <label className="f">Daily budget (HBAR)</label>
              <input className="f" value={form.daily} onChange={(e) => setForm({ ...form, daily: e.target.value })} />
            </div>
            <div>
              <label className="f">Owner approval above (HBAR)</label>
              <input className="f" value={form.threshold} onChange={(e) => setForm({ ...form, threshold: e.target.value })} />
            </div>
            <div>
              <label className="f">Max slippage (bps)</label>
              <input className="f" value={form.slippage} onChange={(e) => setForm({ ...form, slippage: e.target.value })} />
            </div>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <button
              className="btn primary"
              disabled={busy || !isOwner}
              onClick={() =>
                submit(OWNER_ACTIONS.SET_POLICY, {
                  cap: toTinybar(form.cap),
                  daily: toTinybar(form.daily),
                  threshold: toTinybar(form.threshold),
                  expiry: String(vault?.expiry ?? 0),
                  slippage: form.slippage,
                })
              }
            >
              Sign and save mandate
            </button>
            <button
              className={`btn ${vault?.paused ? "primary" : "danger"}`}
              disabled={busy || !isOwner}
              onClick={() => submit(OWNER_ACTIONS.SET_PAUSED, { paused: !vault?.paused })}
            >
              {vault?.paused ? "Resume agent" : "Pause agent"}
            </button>
          </div>
        </div>
      </div>

      {msg && (
        <div className="wrap" style={{ marginTop: 16 }}>
          <div className={`notice ${msg.kind === "err" ? "err" : msg.kind === "ok" ? "ok" : ""}`}>
            {msg.text}{" "}
            {msg.hash && (
              <a href={hashscan.tx(msg.hash)} target="_blank" rel="noreferrer">
                View transaction
              </a>
            )}
            {msg.hcs && (
              <>
                {" · "}
                <a href={msg.hcs} target="_blank" rel="noreferrer">
                  View HCS record
                </a>
              </>
            )}
          </div>
        </div>
      )}

      <div className="wrap" style={{ marginTop: 26 }}>
        <div className="card glow-gold">
          <div className="spread">
            <h3 className="display" style={{ margin: 0 }}>Waiting for your approval</h3>
            <span className="badge pending">{pending.length} pending</span>
          </div>
          {pending.length === 0 ? (
            <p className="muted">No large trades are waiting. Trades above the approval threshold appear here.</p>
          ) : (
            <table className="t" style={{ marginTop: 10 }}>
              <thead>
                <tr>
                  <th>Proposal</th>
                  <th>Side</th>
                  <th>HBAR value</th>
                  <th>Created</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pending.map((p) => (
                  <tr key={p.id}>
                    <td>#{p.id}</td>
                    <td>{p.side === 0 ? "Buy WUSD" : "Sell WUSD"}</td>
                    <td>{hbar(p.hbarValue)} HBAR</td>
                    <td>{when(p.createdAt)}</td>
                    <td>
                      <div className="row">
                        <button className="btn primary small" disabled={busy || !isOwner} onClick={() => submit(OWNER_ACTIONS.APPROVE_PROPOSAL, { proposalId: String(p.id) })}>
                          Approve
                        </button>
                        <button className="btn ghost small" disabled={busy || !isOwner} onClick={() => submit(OWNER_ACTIONS.REJECT_PROPOSAL, { proposalId: String(p.id) })}>
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}
