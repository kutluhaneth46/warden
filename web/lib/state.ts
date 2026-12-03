import "server-only";
import { createPublicClient, http, type Address } from "viem";
import { vaultAbi, exchangeAbi } from "./abis";
import { DEPLOYMENT, RPC_URL, isDeployed } from "./config";

export const hederaTestnet = {
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
} as const;

export const publicClient = createPublicClient({ chain: hederaTestnet, transport: http(RPC_URL) });

export interface Proposal {
  id: number;
  createdAt: number;
  side: number;
  status: number;
  amountIn: string;
  hbarValue: string;
  decisionId: string;
}

export interface VaultState {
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
  poolReserveHbar: string;
  poolReserveWusd: string;
  poolPrice: string;
  executedTrades: number;
  rejectedTrades: number;
  totalHbarTraded: string;
  proposals: Proposal[];
}

export async function readVaultState(): Promise<VaultState | null> {
  if (!isDeployed()) return null;
  const vault = DEPLOYMENT.vault as Address;
  const ex = DEPLOYMENT.exchange as Address;
  const v = { address: vault, abi: vaultAbi } as const;
  const [
    owner,
    agent,
    topic,
    policy,
    dailyRemaining,
    vaultHbar,
    vaultWusd,
    executed,
    rejected,
    total,
    count,
    rh,
    rw,
    price,
  ] = await Promise.all([
    publicClient.readContract({ ...v, functionName: "owner" }),
    publicClient.readContract({ ...v, functionName: "agent" }),
    publicClient.readContract({ ...v, functionName: "auditTopicId" }),
    publicClient.readContract({ ...v, functionName: "policy" }),
    publicClient.readContract({ ...v, functionName: "dailyRemaining" }),
    publicClient.readContract({ ...v, functionName: "hbarBalance" }),
    publicClient.readContract({ ...v, functionName: "wusdBalance" }),
    publicClient.readContract({ ...v, functionName: "executedTrades" }),
    publicClient.readContract({ ...v, functionName: "rejectedTrades" }),
    publicClient.readContract({ ...v, functionName: "totalHbarTraded" }),
    publicClient.readContract({ ...v, functionName: "proposalCount" }),
    publicClient.readContract({ address: ex, abi: exchangeAbi, functionName: "reserveHbar" }),
    publicClient.readContract({ address: ex, abi: exchangeAbi, functionName: "reserveWusd" }),
    publicClient.readContract({ address: ex, abi: exchangeAbi, functionName: "spotPriceWusdPerHbar" }),
  ]);
  const proposals: Proposal[] = [];
  const n = Number(count);
  for (let i = Math.max(0, n - 20); i < n; i++) {
    const p = await publicClient.readContract({ ...v, functionName: "proposals", args: [BigInt(i)] });
    proposals.push({
      id: i + 1,
      createdAt: Number(p[0]),
      side: p[1],
      status: p[2],
      amountIn: p[4].toString(),
      hbarValue: p[5].toString(),
      decisionId: p[6],
    });
  }
  return {
    deployed: true,
    owner,
    agent,
    auditTopicId: topic || DEPLOYMENT.auditTopicId,
    perTradeCap: policy[0].toString(),
    dailyBudget: policy[1].toString(),
    approvalThreshold: policy[2].toString(),
    expiry: Number(policy[3]),
    maxSlippageBps: policy[4],
    paused: policy[5],
    dailyRemaining: dailyRemaining.toString(),
    vaultHbar: vaultHbar.toString(),
    vaultWusd: vaultWusd.toString(),
    poolReserveHbar: rh.toString(),
    poolReserveWusd: rw.toString(),
    poolPrice: price.toString(),
    executedTrades: Number(executed),
    rejectedTrades: Number(rejected),
    totalHbarTraded: total.toString(),
    proposals: proposals.reverse(),
  };
}
