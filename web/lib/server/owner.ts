import "server-only";
import { createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { DEPLOYMENT, isDeployed } from "../config";
import { hederaTestnet, publicClient } from "../state";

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
  return { hash, status: receipt.status };
}
