import Link from "next/link";

export const metadata = { title: "How it works" };

const RULES = [
  ["Per trade cap", "The largest HBAR value the agent may move in one trade."],
  ["Daily budget", "The total HBAR value allowed in a rolling 24 hour window. It resets on its own."],
  ["Approval threshold", "Trades above this size do not execute. They become proposals that only the owner can approve or reject."],
  ["Venue allowlist", "The agent can only trade on exchanges the owner allowed."],
  ["Token allowlist", "The agent can only trade tokens the owner allowed."],
  ["Expiry", "The mandate stops working after a date the owner chooses."],
  ["Pause", "One signed action stops the agent at once. One more resumes it."],
];

export default function How() {
  return (
    <>
      <div className="wrap page-head">
        <div className="kicker">How it works</div>
        <h1 className="display">An agent with judgment, inside a vault with rules</h1>
        <p className="lead">
          Most agent setups put the money and the decision in the same key. If the agent is wrong, tricked or
          compromised, the money is gone. Warden separates the two. The agent decides, the vault holds the funds and
          enforces the owner&apos;s mandate, and HCS records what happened.
        </p>
      </div>

      <section className="section" style={{ paddingTop: 20 }}>
        <div className="wrap grid g3">
          <div className="card glow-mint">
            <h3 className="display">1. The vault holds the funds</h3>
            <p className="muted">
              The owner deposits HBAR into WardenVault. The agent is registered on the vault but has no way to withdraw,
              transfer to itself or change the rules. Its only power is to ask for a trade.
            </p>
          </div>
          <div className="card glow-gold">
            <h3 className="display">2. The agent makes the decision</h3>
            <p className="muted">
              It reads the Hedera network exchange rate, Coinbase spot and 24 hourly candles. It measures how far the
              price sits from its 24 hour average and how volatile it is, then picks BUY, SELL or HOLD and a size.
            </p>
          </div>
          <div className="card glow-violet">
            <h3 className="display">3. The vault rules on it</h3>
            <p className="muted">
              The vault checks the mandate in order. If the trade passes, the vault swaps on WardenExchange, a constant
              product market between HBAR and WUSD. If not, the attempt is recorded as blocked with a reason.
            </p>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap grid g2">
          <div className="card">
            <h3 className="display">The mandate</h3>
            <table className="t">
              <tbody>
                {RULES.map(([k, v]) => (
                  <tr key={k}>
                    <td style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{k}</td>
                    <td className="muted">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card">
            <h3 className="display">How the agent decides</h3>
            <p className="muted">
              The strategy is a smart recurring buy. The base size is scaled by how deep the dip is, up to three times,
              and halved when hourly volatility is high. Before sending, the agent trims the size to the per trade cap
              and the remaining daily budget it reads from the vault, so it rarely wastes a request.
            </p>
            <ul className="muted">
              <li>Price more than 0.40% below the 24 hour average: BUY WUSD with HBAR.</li>
              <li>Price more than 0.60% above the average: SELL part of the WUSD the vault holds.</li>
              <li>Inside the bands: HOLD and wait.</li>
            </ul>
            <p className="muted">
              The decision is deterministic and written in plain language, so every record on HCS explains itself.
            </p>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap card">
          <h3 className="display">Owner actions without exposing the owner key</h3>
          <p className="muted">
            The owner signs mandate changes and approvals as EIP 712 typed data in the browser. A relay submits the
            signed action to OwnerActions, which checks the signature, the nonce and the deadline, then calls the vault
            as its owner delegate. A stolen relay key can waste fees but cannot change the mandate.
          </p>
          <h3 className="display" style={{ marginTop: 20 }}>The audit record</h3>
          <pre className="code mono">{`{
  "app": "warden",
  "type": "decision",
  "decisionId": "0x…",
  "inputs": { "priceUsd": 0.0498, "oracleUsd": 0.0494, "referenceUsd": 0.0501, "deviationBps": -59.8 },
  "decision": { "action": "BUY", "amountIn": "300000000" },
  "reasoning": "HBAR trades at $0.04980, 0.60% below its 24 hour average…",
  "result": { "outcome": "executed", "txHash": "0x…" }
}`}</pre>
          <div className="row" style={{ marginTop: 16 }}>
            <Link className="btn primary" href="/agent">
              Try the agent
            </Link>
            <Link className="btn ghost" href="/audit">
              Read the audit trail
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
