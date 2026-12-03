"use client";
import { encodeAbiParameters, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const OWNER_ACTIONS = {
  SET_POLICY: 1,
  SET_PAUSED: 2,
  APPROVE_PROPOSAL: 4,
  REJECT_PROPOSAL: 5,
} as const;

/// The owner key is kept only in this browser tab's session storage.
const KEY = "warden.owner.session";

export function saveOwnerKey(pk: string) {
  sessionStorage.setItem(KEY, pk.trim());
}
export function loadOwnerKey(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
export function clearOwnerKey() {
  sessionStorage.removeItem(KEY);
}

export function ownerAddress(pk: string): Address | null {
  try {
    return privateKeyToAccount(normalize(pk)).address;
  } catch {
    return null;
  }
}

function normalize(pk: string): Hex {
  const t = pk.trim();
  return (t.startsWith("0x") ? t : `0x${t}`) as Hex;
}

export function encodeParams(action: number, p: Record<string, string | boolean>): Hex {
  switch (action) {
    case OWNER_ACTIONS.SET_POLICY:
      return encodeAbiParameters(
        [{ type: "uint128" }, { type: "uint128" }, { type: "uint128" }, { type: "uint64" }, { type: "uint16" }],
        [BigInt(p.cap as string), BigInt(p.daily as string), BigInt(p.threshold as string), BigInt(p.expiry as string), Number(p.slippage)],
      );
    case OWNER_ACTIONS.SET_PAUSED:
      return encodeAbiParameters([{ type: "bool" }], [Boolean(p.paused)]);
    case OWNER_ACTIONS.APPROVE_PROPOSAL:
    case OWNER_ACTIONS.REJECT_PROPOSAL:
      return encodeAbiParameters([{ type: "uint256" }], [BigInt(p.proposalId as string)]);
    default:
      throw new Error("Unknown action");
  }
}

export async function signOwnerAction(opts: {
  pk: string;
  actionsContract: Address;
  action: number;
  params: Hex;
}) {
  const account = privateKeyToAccount(normalize(opts.pk));
  const nonce = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
  const signature = await account.signTypedData({
    domain: { name: "Warden", version: "1", chainId: 296, verifyingContract: opts.actionsContract },
    types: {
      OwnerAction: [
        { name: "action", type: "uint8" },
        { name: "paramsHash", type: "bytes32" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "OwnerAction",
    message: {
      action: opts.action,
      paramsHash: (await import("viem")).keccak256(opts.params),
      nonce,
      deadline,
    },
  });
  return { action: opts.action, params: opts.params, nonce: nonce.toString(), deadline: deadline.toString(), signature };
}
