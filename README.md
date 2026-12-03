# Warden

**The agent decides. The vault enforces.**

Warden is a guarded DeFi agent on Hedera testnet. I built it for ETHGlobal Agentic Markets.

An autonomous trading agent gets room to act and a hard boundary it cannot cross. The owner keeps HBAR in the `WardenVault` contract and gives the agent a mandate: a per trade cap, a rolling 24 hour budget, an approval threshold for large trades, allowlists of venues and tokens, an expiry and a pause switch. The agent reads live HBAR prices, decides on a smart recurring buy, and asks the vault to trade. The vault checks every rule itself before it swaps. Every decision, its inputs, its reasoning and the vault outcome are written to a Hedera Consensus Service topic as a public audit trail.

| | |
|---|---|
| Live app | https://warden.kutluhaneth.com |
| Network | Hedera testnet, chain id 296 |
| Track | Hedera Smartest DeFi Agent |

## The problem

Most agent setups put the money and the decision in the same key. If the agent is wrong, tricked or compromised, the funds are gone. Off chain checks in the agent code do not help, because whoever controls the agent controls the checks.

## How Warden solves it

1. **The vault holds the funds.** The agent is registered on the vault but cannot withdraw, move funds to itself or change the rules. Its only power is `requestTrade`.
2. **The agent makes the decision.** It reads the Hedera network HBAR/USD exchange rate from the mirror node, the Coinbase spot price and 24 hourly candles. It compares the price with its 24 hour average and measures hourly volatility.
3. **The vault rules on the request.** Trades inside the mandate execute. Trades above the approval threshold become proposals for the owner. Trades outside the mandate are blocked and recorded with a reason, so even a refused attempt is visible on HashScan.
4. **HCS keeps the record.** After every cycle the agent writes one JSON record to its HCS topic through the Hedera Agent Kit `submit_topic_message_tool`.

## How the agent decides

The agent uses a smart recurring buy strategy. It is deterministic, so the same inputs always give the same decision, and every step is written into the HCS record in plain language.

**1. Read the market.** The agent collects three live inputs:

- the Hedera network HBAR/USD exchange rate from the mirror node,
- the Coinbase HBAR/USD spot price,
- the last 24 hourly HBAR/USD candles from Coinbase.

It uses the spot price as the current price and the average of the hourly closes as the reference price. It measures hourly volatility as the standard deviation of hourly log returns.

**2. Compare the price with its 24 hour average.**

| Market condition | Decision | Size |
|---|---|---|
| Price more than 0.40% below the average | BUY WUSD with HBAR | Base size of 2 HBAR, scaled up as the dip gets deeper, up to three times |
| Price more than 0.60% above the average | SELL part of the WUSD the vault holds | Up to half of the WUSD the vault holds, scaled up as the rally gets stronger |
| Inside the bands | HOLD | Nothing is sent |

**3. Adjust for risk.** If hourly volatility is above 1.20%, the agent halves the trade size.

**4. Respect the mandate before sending.** The agent reads the vault and trims the size to the per trade cap, the remaining daily budget and, for buys, the vault balance. It writes down every trim in its reasoning.

**5. Ask the vault and record the outcome.** The agent sends `requestTrade`. The vault applies the same rules again on chain and returns one of three outcomes: executed, waiting for owner approval, or rejected with a reason. The agent then writes one JSON record to the HCS topic with the inputs, the decision, the reasoning and the vault outcome.

The agent console also has three demo buttons that send a chosen request so judges can see each outcome on demand: a small buy the vault executes, a buy above the per trade cap that the vault blocks, and a buy above the approval threshold that waits for the owner. In those records the reasoning says what my strategy decided on its own and what the demo asked for.

## The mandate

| Rule | What it does |
|---|---|
| Per trade cap | Largest HBAR value of one trade |
| Daily budget | Total HBAR value in a rolling 24 hour window |
| Approval threshold | Larger trades wait for the owner as proposals |
| Venue allowlist | Only allowed exchanges can be used |
| Token allowlist | Only allowed tokens can be traded |
| Expiry | The mandate stops after a chosen date |
| Pause | One signed owner action stops the agent |

## Architecture

```mermaid
flowchart LR
  subgraph Owner["Owner, in the browser"]
    O1["Sign an EIP 712 owner action:<br/>update mandate, pause, approve or reject"]
  end
  subgraph Server["Warden server"]
    R["Relay route<br/>pays gas only"]
    A["Agent<br/>live prices and smart DCA decision"]
  end
  subgraph Hedera["Hedera testnet"]
    OA["OwnerActions<br/>verifies the owner signature"]
    V["WardenVault<br/>holds funds and enforces the mandate"]
    X["WardenExchange<br/>HBAR and WUSD pool"]
    T["HCS audit topic<br/>ordered, timestamped records"]
  end
  O1 -->|"signed action"| R
  R -->|"submit signed action"| OA
  OA -->|"owner calls"| V
  A -->|"requestTrade"| V
  V -->|"swap if allowed"| X
  A -->|"decision record via Hedera Agent Kit"| T
  R -->|"owner action record via Hedera Agent Kit"| T
```

1. **The owner signs in the browser.** The owner key stays in the browser tab. The owner signs an EIP 712 action to change the mandate, pause the agent, or approve or reject a large trade.
2. **The relay forwards the signature.** The relay route pays the network fee and submits the signed action to `OwnerActions`. The relay cannot forge or change an action, because the contract recovers the signer and checks that it is the vault owner.
3. **The agent decides and asks.** The agent reads live HBAR prices, makes a smart DCA decision and calls `requestTrade` on the vault. It has no other power over the funds.
4. **The vault rules.** The vault checks the mandate. It executes the trade on `WardenExchange`, holds it as a proposal for the owner, or blocks it and records the reason.
5. **HCS keeps the record.** Every agent decision and every owner action is written to the HCS audit topic through the Hedera Agent Kit, so anyone can replay what happened and why.

- `contracts/src/WardenVault.sol`: holds funds, stores the mandate, executes or blocks trades, manages proposals.
- `contracts/src/OwnerActions.sol`: verifies EIP 712 owner signatures with nonce and deadline, then calls the vault as its owner delegate.
- `contracts/src/WardenExchange.sol`: constant product market between HBAR and WUSD with a 0.30% fee.
- `contracts/src/WardenUSD.sol`: WUSD test token, minted only by the exchange when liquidity is seeded.
- `agent/`: TypeScript agent, market data, strategy, HCS audit writer and CLI.
- `web/`: Next.js dashboard with the owner console, the agent console and the HCS audit trail.

## Hedera services used

- **Hedera Smart Contract Service**: the vault, owner actions and exchange.
- **Hedera Consensus Service**: the ordered audit trail of every decision.
- **Hedera Agent Kit**: writes the audit records with its consensus tool.
- **Mirror node**: reads the network exchange rate and the topic messages.

## Deployment on Hedera testnet

| Contract | EVM address | Hedera id | Deploy transaction |
|---|---|---|---|
| WardenVault | `0x7C0a94595E07B129518DAc7De21b229a129CDEb4` | [0.0.11719255](https://hashscan.io/testnet/contract/0.0.11719255) | [deploy](https://hashscan.io/testnet/transaction/0x5b1da872b649a756511a5545fade8d36d14fc1aaf1925b6edefc538178256395) |
| OwnerActions | `0x6f4A9fE8352640b2261c444a918b17Dca10BD023` | [0.0.11719256](https://hashscan.io/testnet/contract/0.0.11719256) | [deploy](https://hashscan.io/testnet/transaction/0x2eab8da8c809bd47f448091f13c9cff9f6c70445d5f9073f80ba52490b2c563a) |
| WardenExchange | `0xC12e4BaF7D426a687171F04F06fF358E76e96CFE` | [0.0.11719252](https://hashscan.io/testnet/contract/0.0.11719252) | [deploy](https://hashscan.io/testnet/transaction/0x5b4cfb4fb550684bc2fcfe02f2faa7b834591e4b6853c8ae1d5fd641b4000cc8) |
| WardenUSD (WUSD) | `0x1cb5e36Ff67a80FB86C2980164613bF2Ca01B984` | [0.0.11719250](https://hashscan.io/testnet/contract/0.0.11719250) | [deploy](https://hashscan.io/testnet/transaction/0xadd9e1969457b87ff2815018c4e6cf8e8ad2014773cdadf8a77d742a35f07336) |
| HCS audit topic | | [0.0.11719272](https://hashscan.io/testnet/topic/0.0.11719272) | [create topic](https://hashscan.io/testnet/transaction/0.0.11719231-1796333124-606503872) |

The addresses are also stored in `deployments/testnet.json`. The owner account is `0.0.11719231` and the agent account is `0.0.11719267`. The initial mandate is a 20 HBAR per trade cap, a 50 HBAR daily budget, a 10 HBAR approval threshold and 1% maximum slippage.

## Live demo cases on HashScan

| Case | What happened | Vault transaction | HCS audit record |
|---|---|---|---|
| Executed trade | The agent read a price 2.78% above its 24 hour average and sold WUSD worth 3 HBAR. The trade was inside the mandate, so the vault executed it. | [executed sell](https://hashscan.io/testnet/transaction/0x8eba801fb2ed13e9e9f34a8e9331e40252b0f94240897badebdcce7cafd2f3b2) | [sequence 3](https://hashscan.io/testnet/transaction/0.0.11719267-1796333231-935413929) |
| Executed buy from the live site | I pressed "Place a small buy" on the live agent console. The agent asked for a 3 HBAR buy, inside the mandate, so the vault executed it. | [executed buy](https://hashscan.io/testnet/transaction/0x630a0148e56a31664cd2fbf05cbe6f4a06a1294768ff66fe175d1df23ad6f649) | [sequence 8](https://hashscan.io/testnet/transaction/0.0.11719267-1796333660-424712012) |
| Blocked trade | The agent asked for a 25 HBAR buy, above the 20 HBAR per trade cap. The vault rejected it and recorded the reason on chain. | [rejected buy](https://hashscan.io/testnet/transaction/0xcdcfc00cb8276ea9b72e2313595152cf48ad803779320169a7203ba57c4c682c) | [sequence 5](https://hashscan.io/testnet/transaction/0.0.11719267-1796333246-920076795) |
| Owner approval | The agent asked for a 15 HBAR buy, above the 10 HBAR approval threshold, so the vault held it as proposal 1. I approved it with my EIP 712 owner signature through OwnerActions and the vault executed the swap. | [proposal created](https://hashscan.io/testnet/transaction/0x40624fc3831ec167e38364bb72f12882808126605dc2d355667b55121b62d1c0), [owner approved](https://hashscan.io/testnet/transaction/0x6df35718b026c1c35957ad021ce863af2ade65b3dfc56c609cf9fb2629f2e6e9) | [sequence 1, proposal](https://hashscan.io/testnet/transaction/0.0.11719267-1796333163-549111786), [sequence 7, approval](https://hashscan.io/testnet/transaction/0.0.11719231-1796333268-927265979) |
| Owner approval from the owner console | I created a fresh proposal 2, a 12.14 HBAR buy above the 10 HBAR approval threshold. I signed the approval with the owner key and sent it through the same relay route the browser owner console uses. The vault executed the swap and the relay wrote the owner action to HCS. | [proposal created](https://hashscan.io/testnet/transaction/0x2b3af0a702f0ac06e05d72e01a5eae52d0aeab34221f00c6a0dff42eb3884d79), [owner approved](https://hashscan.io/testnet/transaction/0xc0ba1e6ff596f507e3df08575e0a464a765e589e134b5709279225017c8955f9) | [sequence 12, proposal](https://hashscan.io/testnet/transaction/0.0.11719267-1796334015-131980983), [sequence 14, approval](https://hashscan.io/testnet/transaction/0.0.11719267-1796334027-082857387) |
| Owner pause and resume | I paused the agent and resumed it with signed owner actions. Each one is recorded on HCS. | [pause](https://hashscan.io/testnet/transaction/0x3c99f60f707977d3f8f18a0b84a106366eb9d7ab8537dc12c8391f74a0b64273), [resume](https://hashscan.io/testnet/transaction/0x77671b3c02a47cf298a21479d028b7cfb1dd7e172e305070196388ede164067a) | [sequence 15, pause](https://hashscan.io/testnet/transaction/0.0.11719267-1796334057-673133267), [sequence 16, resume](https://hashscan.io/testnet/transaction/0.0.11719267-1796334069-341506848) |
| Owner mandate update | I saved the mandate with a signed owner action, and the relay recorded it on HCS. | [mandate update](https://hashscan.io/testnet/transaction/0xf0aa836b3b020870197615ee6ea30a3f9d6f4f8e56e2c2cd11aafad62ac761c1) | [sequence 17](https://hashscan.io/testnet/transaction/0.0.11719267-1796334091-012128269) |

Every record can be read on the [audit trail page](https://warden.kutluhaneth.com/audit). Records larger than 1024 bytes are split into chunks by HCS, and the dashboard reassembles them.

## Run it yourself

```bash
# contracts
cd contracts
forge test

# deploy to Hedera testnet (owner key in the environment, JSON RPC relay)
forge script script/Deploy.s.sol --rpc-url https://testnet.hashio.io/api --broadcast

# agent
cd ../agent
npm install
npm run status
npm run setup      # creates the HCS audit topic and records it in the vault
npm run cycle      # one decision cycle
npm run cycle -- --force-over-cap   # demo of a blocked trade
npm run cycle -- --force-approval   # demo of a trade waiting for the owner
npm run cycle -- --force-small-buy  # demo of a small buy the vault executes

# dashboard
cd ../web
npm install
npm run dev
```

## Environment variables

See `.env.example`. Keys are only read from the environment and are never committed.

## Tests

- `contracts/test`: 20 Foundry tests covering caps, daily budget, approvals, allowlists, pause, expiry, access control and signed owner actions.
- `agent/test`: strategy tests for holds, dip sizing, caps, budget and volatility.

## License

MIT
