import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["@hiero-ledger/sdk", "@hashgraph/hedera-agent-kit"],
};

export default config;
