import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

const root = path.resolve(import.meta.dirname, "../..");
for (const f of [".env", ".env.local", "../.secrets.env"]) {
  const p = path.resolve(root, f);
  if (fs.existsSync(p)) dotenv.config({ path: p, quiet: true });
}

export interface Deployment {
  network: string;
  chainId: number;
  wusd: string;
  exchange: string;
  vault: string;
  actions: string;
  auditTopicId?: string;
  owner?: string;
  agent?: string;
}

export function loadDeployment(): Deployment | null {
  const p = path.resolve(root, "deployments/testnet.json");
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as Deployment;
}

export function saveDeployment(d: Deployment) {
  const p = path.resolve(root, "deployments/testnet.json");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
}

export const RPC_URL = process.env.HEDERA_RPC_URL ?? "https://testnet.hashio.io/api";
export const MIRROR_URL = "https://testnet.mirrornode.hedera.com";

export function envKey(role: "OWNER" | "AGENT" | "TREASURY"): string | undefined {
  return process.env[`HEDERA_${role}_KEY`];
}

/// Resolve the 0.0.x account id for an EVM address through the mirror node.
export async function accountIdFor(evm: string): Promise<string | null> {
  const res = await fetch(`${MIRROR_URL}/api/v1/accounts/${evm}`);
  if (!res.ok) return null;
  const j = (await res.json()) as { account?: string };
  return j.account ?? null;
}
