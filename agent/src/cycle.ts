// One agent cycle:
// 1. Read live market data.
// 2. Read the owner's mandate and vault balances from the chain.
// 3. Decide BUY, SELL or HOLD and size the trade.
// 4. Ask the vault. The vault enforces the mandate and returns executed, pending or rejected.
// 5. Write the full decision record to the HCS audit topic.
import { createPublicClient, createWalletClient, http, keccak256, toHex, parseEventLogs, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PrivateKey } from "@hiero-ledger/sdk";
import { fetchMarket, type MarketSnapshot } from "./market.js";
import { decide, DEFAULT_STRATEGY, type Decision, type StrategyConfig } from "./strategy.js";
import { vaultAbi, exchangeAbi, REASONS, OUTCOMES } from "./abis.js";
import { submitAudit, testnetClient, hashscanTx, type AuditRecord } from "./audit.js";
import { RPC_URL, accountIdFor, envKey, loadDeployment } from "./config.js";

export const hederaTestnet = {
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
} as const;

export interface CycleOptions {
  strategy?: Partial<StrategyConfig>;
  /// Force a trade to demonstrate a guardrail, e.g. ask for more than the per trade cap.
  force?: { side: 0 | 1; amountIn: bigint; note: string };
  dryRun?: boolean;
}

export interface CycleResult {
  decisionId: Hex;
  market: MarketSnapshot;
  decision: Decision;
  outcome: string;
  reason: string;
  proposalId: string | null;
  txHash: string | null;
  hashscan: string | null;
  hcs: { sequenceNumber: string | null; transactionId: string; hashscan: string } | null;
}

export async function readVaultState(vault: Address, exchange: Address) {
  const pc = createPublicClient({ chain: hederaTestnet, transport: http(RPC_URL) });
  const [policy, dailyRemaining, hbarBal, wusdBal, rh, rw] = await Promise.all([
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "policy" }),
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "dailyRemaining" }),
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "hbarBalance" }),
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "wusdBalance" }),
    pc.readContract({ address: exchange, abi: exchangeAbi, functionName: "reserveHbar" }),
    pc.readContract({ address: exchange, abi: exchangeAbi, functionName: "reserveWusd" }),
  ]);
  return {
    perTradeCap: policy[0],
    dailyBudget: policy[1],
    approvalThreshold: policy[2],
    expiry: policy[3],
    paused: policy[5],
    dailyRemaining,
    vaultHbar: hbarBal,
    vaultWusd: wusdBal,
    poolReserveHbar: rh,
    poolReserveWusd: rw,
  };
}

export async function runCycle(opts: CycleOptions = {}): Promise<CycleResult> {
  const dep = loadDeployment();
  if (!dep) throw new Error("No deployment found. Run setup first.");
  const vault = dep.vault as Address;
  const exchange = dep.exchange as Address;

  const [market, state] = await Promise.all([fetchMarket(), readVaultState(vault, exchange)]);

  const decision = decide(
    {
      priceUsd: market.priceUsd,
      hourlyCloses: market.hourly.map((c) => c.close),
      perTradeCapTinybar: state.perTradeCap,
      dailyRemainingTinybar: state.dailyRemaining,
      vaultHbarTinybar: state.vaultHbar,
      vaultWusdUnits: state.vaultWusd,
      poolReserveHbarTinybar: state.poolReserveHbar,
      poolReserveWusdUnits: state.poolReserveWusd,
    },
    { ...DEFAULT_STRATEGY, ...(opts.strategy ?? {}) },
  );

  if (opts.force) {
    const ownSignal = decision.action;
    decision.action = opts.force.side === 0 ? "BUY" : "SELL";
    decision.side = opts.force.side;
    decision.amountIn = opts.force.amountIn;
    decision.reasoning = `${decision.reasoning.split(". The ")[0]}. On its own my strategy decided ${ownSignal}. For this demo ${opts.force.note}`;
  }

  const decisionId = keccak256(
    toHex(JSON.stringify({ t: market.fetchedAt, a: decision.action, n: decision.amountIn.toString(), r: Math.random() })),
  );

  let outcome = decision.action === "HOLD" ? "hold" : "not_submitted";
  let reason = "ok";
  let proposalId: string | null = null;
  let txHash: string | null = null;

  const agentKey = envKey("AGENT");
  if (decision.action !== "HOLD" && decision.amountIn > 0n && !opts.dryRun) {
    if (!agentKey) throw new Error("HEDERA_AGENT_KEY is not set.");
    const account = privateKeyToAccount(agentKey as Hex);
    const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http(RPC_URL) });
    const pc = createPublicClient({ chain: hederaTestnet, transport: http(RPC_URL) });
    const hash = await wallet.writeContract({
      address: vault,
      abi: vaultAbi,
      functionName: "requestTrade",
      args: [exchange, decision.side, decision.amountIn, decisionId],
      gas: 1_500_000n,
    });
    const receipt = await pc.waitForTransactionReceipt({ hash });
    txHash = hash;
    const logs = parseEventLogs({ abi: vaultAbi, logs: receipt.logs });
    for (const l of logs) {
      if (l.eventName === "TradeExecuted") outcome = "executed";
      if (l.eventName === "ApprovalRequested") {
        outcome = "pending_owner_approval";
        proposalId = (l.args as { proposalId: bigint }).proposalId.toString();
      }
      if (l.eventName === "TradeRejected") {
        outcome = "rejected";
        reason = REASONS[(l.args as { reason: number }).reason] ?? "unknown";
      }
    }
    if (receipt.status !== "success") outcome = "failed";
  }
  void OUTCOMES;

  // HCS audit record
  let hcs: CycleResult["hcs"] = null;
  const topicId = dep.auditTopicId;
  if (topicId && agentKey && !opts.dryRun) {
    const agentEvm = account_address(agentKey);
    const agentId = await accountIdFor(agentEvm);
    if (agentId) {
      const client = testnetClient(agentId, PrivateKey.fromStringECDSA(agentKey.replace(/^0x/, "")));
      const record: AuditRecord = {
        app: "warden",
        v: 1,
        type: "decision",
        time: new Date().toISOString(),
        decisionId,
        agent: agentId,
        vault: dep.vault,
        inputs: {
          priceUsd: market.priceUsd,
          oracleUsd: market.oracleUsd,
          spotUsd: market.spotUsd,
          referenceUsd: Number(decision.referenceUsd.toFixed(6)),
          deviationBps: Number(decision.deviationBps.toFixed(2)),
          volatilityBps: Number(decision.volatilityBps.toFixed(2)),
          sources: market.sources,
          mandate: {
            perTradeCapTinybar: state.perTradeCap.toString(),
            dailyBudgetTinybar: state.dailyBudget.toString(),
            dailyRemainingTinybar: state.dailyRemaining.toString(),
            approvalThresholdTinybar: state.approvalThreshold.toString(),
            paused: state.paused,
          },
        },
        decision: {
          action: decision.action,
          side: decision.side === 0 ? "buy_wusd_with_hbar" : "sell_wusd_for_hbar",
          amountIn: decision.amountIn.toString(),
          hbarValueTinybar: decision.hbarValueTinybar.toString(),
        },
        reasoning: decision.reasoning,
        result: { outcome, reason, proposalId, txHash },
      };
      const r = await submitAudit(client, topicId, record);
      hcs = { sequenceNumber: r.sequenceNumber, transactionId: r.transactionId, hashscan: hashscanTx(r.transactionId) };
      client.close();
    }
  }

  return {
    decisionId,
    market,
    decision,
    outcome,
    reason,
    proposalId,
    txHash,
    hashscan: txHash ? `https://hashscan.io/testnet/transaction/${txHash}` : null,
    hcs,
  };
}

function account_address(key: string): string {
  return privateKeyToAccount(key as Hex).address;
}
