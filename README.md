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

The strategy is a smart recurring buy:

- Price more than 0.40% below the 24 hour average: BUY WUSD with HBAR. The deeper the dip, the larger the buy, up to three times the base size.
- Price more than 0.60% above the average: SELL part of the WUSD the vault holds.
- Inside the bands: HOLD.
- High hourly volatility halves the trade size.
- Before sending, the agent trims the size to the per trade cap and the remaining daily budget it reads from the vault.

The decision is deterministic and explained in plain language, so every HCS record says exactly why the agent acted.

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

```
 Owner (browser)                 Agent (server)                  Hedera testnet
 ┌──────────────────┐            ┌────────────────────┐          ┌──────────────────────────┐
 │ Sign EIP 712     │            │ Live prices:       │          │ WardenVault              │
 │ owner action     │            │  Hedera rate       │  request │  mandate checks          │
 └────────┬─────────┘            │  Coinbase spot     │ ───────► │  proposals for owner     │
          │                      │  24h candles       │          │  swap on WardenExchange  │
          ▼                      │ Smart DCA decision │          ├──────────────────────────┤
 ┌──────────────────┐            └─────────┬──────────┘          │ WardenExchange (HBAR/WUSD)│
 │ Relay pays gas   │ ─────────────────────┼───────────────────► ├──────────────────────────┤
 │ OwnerActions     │                      │ audit record        │ HCS audit topic          │
 │ checks signature │                      └───────────────────► │ via Hedera Agent Kit     │
 └──────────────────┘                                            └──────────────────────────┘
```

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
