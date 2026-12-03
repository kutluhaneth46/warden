import "server-only";
import { createWalletClient, http, decodeAbiParameters, parseEventLogs, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PrivateKey } from "@hiero-ledger/sdk";
import { DEPLOYMENT, isDeployed } from "../config";
import { hederaTestnet, publicClient } from "../state";
import { vaultAbi, REASONS } from "../abis";
import { submitAudit, testnetClient, hashscanTx, type AuditRecord } from "../audit";

const actionsAbi = [
  {
    type: "function",
    name: "execute",
    stateMutability: "nonpayable",
    inputs: [
      { name: "action", type: "uint8" },
      { name: "params", type: "bytes" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ type: "bytes" }],
  },
] as const;

const ACTION_SET_POLICY = 1;
const ACTION_SET_PAUSED = 2;
const ACTION_APPROVE_PROPOSAL = 4;
const ACTION_REJECT_PROPOSAL = 5;

/// Submits an owner signed action through OwnerActions. The relay key only pays gas.
/// It cannot forge an action: the contract checks that the signature belongs to the vault owner.
export async function relayOwnerAction(body: {
  action: number;
  params: Hex;
  nonce: string;
  deadline: string;
  signature: Hex;
}) {
  if (!isDeployed()) throw new Error("The contracts are not deployed on Hedera testnet yet.");
  const relayKey = (process.env.HEDERA_RELAY_KEY ?? process.env.HEDERA_AGENT_KEY) as Hex | undefined;
  if (!relayKey) throw new Error("The relay is offline right now.");
  const allowed = [ACTION_SET_POLICY, ACTION_SET_PAUSED, ACTION_APPROVE_PROPOSAL, ACTION_REJECT_PROPOSAL];
  if (!allowed.includes(body.action)) throw new Error("Unknown owner action.");
  const wallet = createWalletClient({ account: privateKeyToAccount(relayKey), chain: hederaTestnet, transport: http() });
  const hash = await wallet.writeContract({
    address: DEPLOYMENT.actions as Address,
    abi: actionsAbi,
    functionName: "execute",
    args: [body.action, body.params, BigInt(body.nonce), BigInt(body.deadline), body.signature],
    gas: 1_500_000n,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, status: receipt.status, logs: receipt.logs };
}

const ACTION_NAMES: Record<number, string> = {
  1: "SET_POLICY",
  2: "SET_PAUSED",
  4: "APPROVE_PROPOSAL",
  5: "REJECT_PROPOSAL",
};

const ownerEventsAbi = [
  {
    type: "event",
    name: "PolicyUpdated",
    inputs: [
      { name: "perTradeCap", type: "uint128", indexed: false },
      { name: "dailyBudget", type: "uint128", indexed: false },
      { name: "approvalThreshold", type: "uint128", indexed: false },
      { name: "expiry", type: "uint64", indexed: false },
      { name: "maxSlippageBps", type: "uint16", indexed: false },
    ],
  },
  { type: "event", name: "PausedSet", inputs: [{ name: "paused", type: "bool", indexed: false }] },
  {
    type: "event",
    name: "ProposalResolved",
    inputs: [
      { name: "proposalId", type: "uint256", indexed: true },
      { name: "status", type: "uint8", indexed: false },
    ],
  },
] as const;

const hbar = (t: bigint) => (Number(t) / 1e8).toFixed(2);

async function accountIdForEvm(evm: string): Promise<string | null> {
  const res = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${evm}`);
  if (!res.ok) return null;
  const j = (await res.json()) as { account?: string };
  return j.account ?? null;
}

export interface OwnerAudit {
  transactionId: string;
  hashscan: string;
  sequenceNumber: string | null;
}

/// Writes one HCS record for a confirmed owner action. The record describes what the owner signed,
/// what the vault did with it, and links the owner action transaction.
export async function writeOwnerAudit(body: {
  action: number;
  params: Hex;
  nonce: string;
  hash: Hex;
  logs: { address: string; topics: readonly Hex[]; data: Hex }[];
}): Promise<OwnerAudit | null> {
  const topicId = DEPLOYMENT.auditTopicId;
  const relayKey = (process.env.HEDERA_RELAY_KEY ?? process.env.HEDERA_AGENT_KEY) as Hex | undefined;
  if (!topicId || !relayKey) return null;
  const name = ACTION_NAMES[body.action] ?? `ACTION_${body.action}`;
  const vault = DEPLOYMENT.vault.toLowerCase();
  const events = parseEventLogs({ abi: [...ownerEventsAbi, ...vaultAbi], logs: body.logs as never }).filter(
    (l) => l.address.toLowerCase() === vault,
  );

  const decision: Record<string, unknown> = { action: name };
  let outcome = "applied";
  let reasoning = "";
  let decisionId = "";

  if (body.action === 4 || body.action === 5) {
    const [proposalId] = decodeAbiParameters([{ type: "uint256" }], body.params);
    const p = (await publicClient.readContract({
      address: DEPLOYMENT.vault as Address,
      abi: vaultAbi,
      functionName: "proposals",
      args: [proposalId - 1n],
    })) as readonly [bigint, number, number, string, bigint, bigint, Hex];
    const side = p[1] === 0 ? "buy" : "sell";
    const value = hbar(p[5]);
    decisionId = p[6];
    decision.proposalId = proposalId.toString();
    decision.side = side === "buy" ? "buy_wusd_with_hbar" : "sell_wusd_for_hbar";
    decision.hbarValueTinybar = p[5].toString();
    const rejected = events.find((e) => e.eventName === "TradeRejected") as { args: { reason: number } } | undefined;
    if (body.action === 5) {
      outcome = "rejected_by_owner";
      reasoning = `As the owner I reviewed proposal ${proposalId}, a ${side} worth ${value} HBAR that was above my approval threshold, and I rejected it with my owner signature. The vault did not trade.`;
    } else if (Number(p[2]) === 1) {
      outcome = "executed";
      reasoning = `As the owner I reviewed proposal ${proposalId}, a ${side} worth ${value} HBAR that was above my approval threshold of ${hbar(await readThreshold())} HBAR, and I approved it with my owner signature. The vault executed the swap.`;
    } else {
      outcome = "approved_but_not_executed";
      const why = rejected ? REASONS[Number(rejected.args.reason)] ?? "unknown" : Number(p[2]) === 3 ? "proposal expired" : "unknown";
      reasoning = `As the owner I approved proposal ${proposalId}, a ${side} worth ${value} HBAR, with my owner signature, but the vault did not execute it: ${why}.`;
    }
  } else if (body.action === 2) {
    const [paused] = decodeAbiParameters([{ type: "bool" }], body.params);
    decision.paused = paused;
    outcome = paused ? "agent_paused" : "agent_resumed";
    reasoning = paused
      ? "As the owner I paused the agent with my owner signature. The vault now refuses every agent request until I resume it."
      : "As the owner I resumed the agent with my owner signature. The vault accepts agent requests again, inside the mandate.";
  } else if (body.action === 1) {
    const [cap, daily, threshold, expiry, slippage] = decodeAbiParameters(
      [{ type: "uint128" }, { type: "uint128" }, { type: "uint128" }, { type: "uint64" }, { type: "uint16" }],
      body.params,
    );
    decision.mandate = {
      perTradeCapTinybar: cap.toString(),
      dailyBudgetTinybar: daily.toString(),
      approvalThresholdTinybar: threshold.toString(),
      expiry: expiry.toString(),
      maxSlippageBps: Number(slippage),
    };
    outcome = "mandate_updated";
    reasoning = `As the owner I updated the mandate with my owner signature: per trade cap ${hbar(cap)} HBAR, daily budget ${hbar(daily)} HBAR, owner approval above ${hbar(threshold)} HBAR, maximum slippage ${(Number(slippage) / 100).toFixed(2)}%. The vault enforces the new rules from this point on.`;
  }

  const record: AuditRecord = {
    app: "warden",
    v: 1,
    type: "owner_action",
    time: new Date().toISOString(),
    decisionId,
    vault: DEPLOYMENT.vault,
    decision,
    reasoning,
    result: { outcome, txHash: body.hash, nonce: body.nonce, signedBy: "owner", relayedBy: "relay" },
  };

  const relayId = await accountIdForEvm(privateKeyToAccount(relayKey).address);
  if (!relayId) return null;
  const client = testnetClient(relayId, PrivateKey.fromStringECDSA(relayKey.replace(/^0x/, "")));
  try {
    const r = await submitAudit(client, topicId, record);
    return { transactionId: r.transactionId, hashscan: hashscanTx(r.transactionId), sequenceNumber: r.sequenceNumber };
  } finally {
    client.close();
  }
}

async function readThreshold(): Promise<bigint> {
  const p = (await publicClient.readContract({
    address: DEPLOYMENT.vault as Address,
    abi: vaultAbi,
    functionName: "policy",
  })) as readonly unknown[];
  return BigInt(p[2] as bigint);
}
