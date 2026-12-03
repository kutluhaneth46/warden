// Warden agent CLI
//   npm run status                     show accounts, balances and vault mandate
//   npm run setup                      create the HCS audit topic and record it in the vault
//   npm run cycle                      run one decision cycle
//   npm run cycle -- --force-over-cap  demo: ask for a trade above the per trade cap
import { PrivateKey, TopicCreateTransaction, Hbar } from "@hiero-ledger/sdk";
import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runCycle, hederaTestnet } from "./cycle.js";
import { vaultAbi } from "./abis.js";
import { testnetClient, hashscanTopic } from "./audit.js";
import { RPC_URL, MIRROR_URL, accountIdFor, envKey, loadDeployment, saveDeployment } from "./config.js";

async function balance(evmOrId: string): Promise<string> {
  const res = await fetch(`${MIRROR_URL}/api/v1/accounts/${evmOrId}`);
  if (!res.ok) return "not created yet";
  const j = (await res.json()) as { balance?: { balance: number } };
  return `${((j.balance?.balance ?? 0) / 1e8).toFixed(4)} HBAR`;
}

async function status() {
  for (const role of ["OWNER", "AGENT", "TREASURY"] as const) {
    const key = envKey(role);
    if (!key) {
      console.log(`${role}: key not set`);
      continue;
    }
    const evm = privateKeyToAccount(key as Hex).address;
    const id = await accountIdFor(evm);
    console.log(`${role}: ${evm}  account ${id ?? "not created yet"}  balance ${await balance(evm)}`);
  }
  const dep = loadDeployment();
  if (!dep) {
    console.log("No deployment yet.");
    return;
  }
  console.log("Deployment:", dep);
  const pc = createPublicClient({ chain: hederaTestnet, transport: http(RPC_URL) });
  const vault = dep.vault as Address;
  const [policy, remaining, h, w] = await Promise.all([
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "policy" }),
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "dailyRemaining" }),
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "hbarBalance" }),
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "wusdBalance" }),
  ]);
  const f = (t: bigint) => (Number(t) / 1e8).toFixed(2);
  console.log(
    `Mandate: per trade ${f(policy[0])} HBAR, daily ${f(policy[1])} HBAR, approval above ${f(policy[2])} HBAR, paused ${policy[5]}`,
  );
  console.log(`Daily remaining ${f(remaining)} HBAR. Vault holds ${f(h)} HBAR and ${(Number(w) / 1e6).toFixed(4)} WUSD.`);
}

async function setup() {
  const dep = loadDeployment();
  if (!dep) throw new Error("Deploy the contracts first.");
  const ownerKey = envKey("OWNER");
  if (!ownerKey) throw new Error("HEDERA_OWNER_KEY is not set.");
  const owner = privateKeyToAccount(ownerKey as Hex);
  const ownerId = await accountIdFor(owner.address);
  if (!ownerId) throw new Error("The owner account is not funded on testnet yet.");

  if (!dep.auditTopicId) {
    const client = testnetClient(ownerId, PrivateKey.fromStringECDSA(ownerKey.replace(/^0x/, "")));
    const resp = await new TopicCreateTransaction()
      .setTopicMemo("Warden decision audit trail")
      .setMaxTransactionFee(new Hbar(5))
      .execute(client);
    const receipt = await resp.getReceipt(client);
    dep.auditTopicId = receipt.topicId!.toString();
    client.close();
    console.log(`Audit topic created: ${dep.auditTopicId}  ${hashscanTopic(dep.auditTopicId)}`);
  }

  const pc = createPublicClient({ chain: hederaTestnet, transport: http(RPC_URL) });
  const current = await pc.readContract({ address: dep.vault as Address, abi: vaultAbi, functionName: "auditTopicId" });
  if (current !== dep.auditTopicId) {
    const wallet = createWalletClient({ account: owner, chain: hederaTestnet, transport: http(RPC_URL) });
    const hash = await wallet.writeContract({
      address: dep.vault as Address,
      abi: vaultAbi,
      functionName: "setAuditTopicId",
      args: [dep.auditTopicId!],
    });
    await pc.waitForTransactionReceipt({ hash });
    console.log(`Audit topic recorded in the vault: ${hash}`);
  }
  dep.owner = owner.address;
  const agentKey = envKey("AGENT");
  if (agentKey) dep.agent = privateKeyToAccount(agentKey as Hex).address;
  saveDeployment(dep);
}

async function cycle(args: string[]) {
  const force = args.includes("--force-over-cap")
    ? { side: 0 as const, amountIn: 2_500_000_000n, note: "I ask for 25 HBAR, above the 20 HBAR per trade cap, to show the vault blocking it." }
    : args.includes("--force-approval")
      ? { side: 0 as const, amountIn: 1_500_000_000n, note: "I ask for 15 HBAR, above the 10 HBAR approval threshold, so the owner must approve." }
      : args.includes("--force-small-buy")
        ? { side: 0 as const, amountIn: 300_000_000n, note: "I place a 3 HBAR buy, inside the per trade cap and below the approval threshold, to show a trade the vault executes." }
      : undefined;
  const r = await runCycle({ force, dryRun: args.includes("--dry-run") });
  const d = r.decision;
  console.log(`Price $${r.market.priceUsd.toFixed(5)} | 24h avg $${d.referenceUsd.toFixed(5)} | deviation ${(d.deviationBps / 100).toFixed(2)}% | volatility ${(d.volatilityBps / 100).toFixed(2)}%`);
  console.log(`Decision: ${d.action}`);
  console.log(`Reasoning: ${d.reasoning}`);
  console.log(`Vault outcome: ${r.outcome}${r.reason !== "ok" ? ` (${r.reason})` : ""}${r.proposalId ? ` proposal #${r.proposalId}` : ""}`);
  if (r.hashscan) console.log(`Transaction: ${r.hashscan}`);
  if (r.hcs) console.log(`HCS record: ${r.hcs.hashscan}`);
}

const [cmd, ...rest] = process.argv.slice(2);
const run = cmd === "status" ? status : cmd === "setup" ? setup : cmd === "cycle" ? () => cycle(rest) : null;
if (!run) {
  console.log("Usage: tsx src/cli.ts <status|setup|cycle> [--dry-run] [--force-small-buy] [--force-over-cap] [--force-approval]");
  process.exit(1);
}
run().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
