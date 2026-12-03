export const LINKS = {
  x: "https://x.com/kutluhaneth",
  telegram: "https://t.me/kutluhaneth",
  github: "https://github.com/kutluhaneth46",
  site: "https://kutluhaneth.com",
};
export const REPO = "https://github.com/kutluhaneth46/warden";

// Hedera testnet deployment. Filled after the contracts are deployed.
export const DEPLOYMENT = {
  network: "Hedera testnet",
  chainId: 296,
  wusd: process.env.NEXT_PUBLIC_WUSD ?? "",
  exchange: process.env.NEXT_PUBLIC_EXCHANGE ?? "",
  vault: process.env.NEXT_PUBLIC_VAULT ?? "",
  actions: process.env.NEXT_PUBLIC_ACTIONS ?? "",
  auditTopicId: process.env.NEXT_PUBLIC_AUDIT_TOPIC ?? "",
};

export const RPC_URL = process.env.HEDERA_RPC_URL ?? "https://testnet.hashio.io/api";
export const MIRROR_URL = "https://testnet.mirrornode.hedera.com";

export const isDeployed = () => /^0x[0-9a-fA-F]{40}$/.test(DEPLOYMENT.vault);

export const hashscan = {
  contract: (a: string) => `https://hashscan.io/testnet/contract/${a}`,
  account: (a: string) => `https://hashscan.io/testnet/account/${a}`,
  topic: (t: string) => `https://hashscan.io/testnet/topic/${t}`,
  tx: (id: string) => {
    const m = id.match(/^(0\.0\.\d+)@(\d+)\.(\d+)$/);
    return `https://hashscan.io/testnet/transaction/${m ? `${m[1]}-${m[2]}-${m[3]}` : id}`;
  },
};
