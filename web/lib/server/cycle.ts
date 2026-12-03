import "server-only";
import { createWalletClient, http, keccak256, toHex, parseEventLogs, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PrivateKey } from "@hiero-ledger/sdk";
import { fetchMarket } from "../market";
import { decide } from "../strategy";
import { vaultAbi, REASONS } from "../abis";
import { submitAudit, testnetClient, hashscanTx, type AuditRecord } from "../audit";
import { DEPLOYMENT, isDeployed } from "../config";
import { hederaTestnet, publicClient, readVaultState } from "../state";

const hbarText = (t: bigint) => (Number(t) / 1e8).toFixed(2);

export type DemoMode = "normal" | "small_buy" | "over_cap" | "needs_approval";

export interface CycleResponse {
  ok: boolean;
  error?: string;
  decisionId?: string;
  action?: string;
  reasoning?: string;
  amountIn?: string;
  side?: number;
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
  outcome?: string;
  reason?: string;
  proposalId?: string | null;
  txHash?: string | null;
  hcs?: { transactionId: string; hashscan: string } | null;
}

async function accountIdForEvm(evm: string): Promise<string | null> {
  const res = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${evm}`);
  if (!res.ok) return null;
  const j = (await res.json()) as { account?: string };
  return j.account ?? null;
}

export async function runAgentCycle(mode: DemoMode = "normal"): Promise<CycleResponse> {
  if (!isDeployed()) return { ok: false, error: "The contracts are not deployed on Hedera testnet yet." };
  const agentKey = process.env.HEDERA_AGENT_KEY as Hex | undefined;
  if (!agentKey) return { ok: false, error: "The agent key is not configured." };

  const vault = DEPLOYMENT.vault as Address;
  const exchange = DEPLOYMENT.exchange as Address;
  const [market, state] = await Promise.all([fetchMarket(), readVaultState()]);
  if (!state) return { ok: false, error: "Could not read the vault." };

  const decision = decide({
    priceUsd: market.priceUsd,
    hourlyCloses: market.hourly.map((c) => c.close),
    perTradeCapTinybar: BigInt(state.perTradeCap),
    dailyRemainingTinybar: BigInt(state.dailyRemaining),
    vaultHbarTinybar: BigInt(state.vaultHbar),
    vaultWusdUnits: BigInt(state.vaultWusd),
    poolReserveHbarTinybar: BigInt(state.poolReserveHbar),
    poolReserveWusdUnits: BigInt(state.poolReserveWusd),
  });

  // Keep the market view and say what my own strategy decided, then explain the demo request.
  const marketView = decision.reasoning.split(". The ")[0] + ".";
  const ownSignal = decision.action;
  if (mode === "small_buy") {
    decision.action = "BUY";
    decision.side = 0;
    decision.amountIn = 300_000_000n;
    decision.reasoning = `${marketView} On its own my strategy decided ${ownSignal}. For this demo I ask for a 3 HBAR buy, inside the per trade cap and below the approval threshold, to show a trade the vault executes.`;
  } else if (mode === "over_cap") {
    const cap = BigInt(state.perTradeCap);
    decision.action = "BUY";
    decision.side = 0;
    decision.amountIn = cap + cap / 4n;
    decision.reasoning = `${marketView} On its own my strategy decided ${ownSignal}. For this demo I deliberately ask for ${(Number(decision.amountIn) / 1e8).toFixed(0)} HBAR, above the per trade cap of ${hbarText(cap)} HBAR, to show the vault blocking it.`;
  } else if (mode === "needs_approval") {
    const th = BigInt(state.approvalThreshold);
    const cap = BigInt(state.perTradeCap);
    // Stay above the approval threshold, but inside the cap, the remaining daily budget and the vault balance,
    // so the owner can actually approve the proposal later.
    const room = [cap, BigInt(state.dailyRemaining), BigInt(state.vaultHbar)].reduce((a, b) => (b < a ? b : a));
    let amt = th + (room > th ? (room - th) / 2n : 0n);
    if (amt > cap) amt = cap;
    decision.action = "BUY";
    decision.side = 0;
    decision.amountIn = amt;
    decision.reasoning = `${marketView} On its own my strategy decided ${ownSignal}. For this demo I ask for a ${hbarText(decision.amountIn)} HBAR buy, above the owner approval threshold of ${hbarText(th)} HBAR, so it waits for the owner.`;
  }

  const decisionId = keccak256(toHex(`${market.fetchedAt}|${decision.action}|${decision.amountIn}|${crypto.randomUUID()}`));

  let outcome = decision.action === "HOLD" ? "hold" : "not_submitted";
  let reason = "ok";
  let proposalId: string | null = null;
  let txHash: string | null = null;

  if (decision.action !== "HOLD" && decision.amountIn > 0n) {
    const account = privateKeyToAccount(agentKey);
    const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http() });
    const hash = await wallet.writeContract({
      address: vault,
      abi: vaultAbi,
      functionName: "requestTrade",
      args: [exchange, decision.side, decision.amountIn, decisionId],
      gas: 1_500_000n,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    txHash = hash;
    for (const l of parseEventLogs({ abi: vaultAbi, logs: receipt.logs })) {
      if (l.eventName === "TradeExecuted") outcome = "executed";
      if (l.eventName === "ApprovalRequested") {
        outcome = "pending_owner_approval";
        proposalId = String((l.args as { proposalId: bigint }).proposalId);
      }
      if (l.eventName === "TradeRejected") {
        outcome = "rejected";
        reason = REASONS[(l.args as { reason: number }).reason] ?? "unknown";
      }
    }
    if (receipt.status !== "success") outcome = "failed";
  }

  let hcs: CycleResponse["hcs"] = null;
  const topicId = state.auditTopicId;
  if (topicId) {
    try {
      const agentId = await accountIdForEvm(privateKeyToAccount(agentKey).address);
      if (agentId) {
        const client = testnetClient(agentId, PrivateKey.fromStringECDSA(agentKey.replace(/^0x/, "")));
        const record: AuditRecord = {
          app: "warden",
          v: 1,
          type: "decision",
          time: new Date().toISOString(),
          decisionId,
          agent: agentId,
          vault,
          inputs: {
            priceUsd: market.priceUsd,
            oracleUsd: market.oracleUsd,
            spotUsd: market.spotUsd,
            referenceUsd: Number(decision.referenceUsd.toFixed(6)),
            deviationBps: Number(decision.deviationBps.toFixed(2)),
            volatilityBps: Number(decision.volatilityBps.toFixed(2)),
            sources: market.sources,
            mandate: {
              perTradeCapTinybar: state.perTradeCap,
              dailyBudgetTinybar: state.dailyBudget,
              dailyRemainingTinybar: state.dailyRemaining,
              approvalThresholdTinybar: state.approvalThreshold,
              paused: state.paused,
            },
          },
          decision: {
            action: decision.action,
            side: decision.side === 0 ? "buy_wusd_with_hbar" : "sell_wusd_for_hbar",
            amountIn: decision.amountIn.toString(),
          },
          reasoning: decision.reasoning,
          result: { outcome, reason, proposalId, txHash },
        };
        const r = await submitAudit(client, topicId, record);
        hcs = { transactionId: r.transactionId, hashscan: hashscanTx(r.transactionId) };
        client.close();
      }
    } catch (e) {
      console.error("HCS submit failed", e instanceof Error ? e.message : e);
    }
  }

  return {
    ok: true,
    decisionId,
    action: decision.action,
    reasoning: decision.reasoning,
    amountIn: decision.amountIn.toString(),
    side: decision.side,
    market: {
      priceUsd: market.priceUsd,
      oracleUsd: market.oracleUsd,
      spotUsd: market.spotUsd,
      referenceUsd: decision.referenceUsd,
      deviationBps: decision.deviationBps,
      volatilityBps: decision.volatilityBps,
      sources: market.sources,
      hourly: market.hourly,
    },
    outcome,
    reason,
    proposalId,
    txHash,
    hcs,
  };
}
