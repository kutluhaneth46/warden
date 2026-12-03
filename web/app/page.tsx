import Link from "next/link";
import { HeroPanel } from "@/components/HeroPanel";

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="wrap hero-grid">
          <div>
            <span className="eyebrow">Guarded DeFi agent · Hedera testnet</span>
            <h1 className="hero-title display">
              The agent decides. <span className="grad">The vault enforces.</span>
            </h1>
            <p className="lead">
              Warden gives an autonomous trading agent room to act and a hard boundary it cannot cross. You keep the
              funds in a vault contract and hand the agent a mandate: a per trade cap, a daily budget, an approval
              threshold for large moves and lists of allowed venues and tokens. The agent reads live HBAR prices,
              decides and asks. The vault checks every rule onchain before a single tinybar moves.
            </p>
            <div className="row" style={{ marginTop: 28 }}>
              <Link className="btn primary" href="/agent">
                Watch the agent decide
              </Link>
              <Link className="btn ghost" href="/owner">
                Open the owner console
              </Link>
            </div>
          </div>
          <HeroPanel />
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="kicker">How it works</div>
          <h2 className="display">Four steps, and the owner stays in control of all of them</h2>
          <div className="flow" style={{ marginTop: 26 }}>
            <div className="step">
              <div className="n" style={{ background: "var(--mint)" }}>1</div>
              <h3 className="display">The owner sets the mandate</h3>
              <p>Deposit HBAR into the vault and choose the per trade cap, the daily budget, the approval threshold, allowed venues and tokens, and an expiry.</p>
            </div>
            <div className="step">
              <div className="n" style={{ background: "#69d8ff" }}>2</div>
              <h3 className="display">The agent reads the market</h3>
              <p>Every cycle it pulls the Hedera network exchange rate, the Coinbase spot price and 24 hours of hourly candles, then compares the price with its average.</p>
            </div>
            <div className="step">
              <div className="n" style={{ background: "var(--violet)" }}>3</div>
              <h3 className="display">The vault rules on the request</h3>
              <p>Small trades inside the mandate execute. Trades above the approval threshold wait for the owner. Anything outside the mandate is blocked and recorded.</p>
            </div>
            <div className="step">
              <div className="n" style={{ background: "var(--pink)" }}>4</div>
              <h3 className="display">HCS keeps the record</h3>
              <p>Each decision, its inputs, its reasoning and the vault outcome are written to a Hedera Consensus Service topic that anyone can verify on HashScan.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 10 }}>
        <div className="wrap grid g3">
          <div className="card glow-mint">
            <h3 className="display">Limits enforced onchain</h3>
            <p className="muted">
              The agent key can only call one function, and it never holds the funds. The vault contract checks the caps,
              the budget, the allowlists, the expiry and the pause before it swaps, so a compromised agent cannot
              overspend.
            </p>
          </div>
          <div className="card glow-gold">
            <h3 className="display">A human for the big moves</h3>
            <p className="muted">
              Trades above the approval threshold become proposals. The owner approves or rejects them by signing in the
              browser. The owner key never touches a server.
            </p>
          </div>
          <div className="card glow-violet">
            <h3 className="display">Decisions you can audit</h3>
            <p className="muted">
              The HCS topic is an ordered, timestamped log of what the agent saw, what it decided and what the vault did,
              including every blocked attempt. Trust comes from the record, not from promises.
            </p>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 10 }}>
        <div className="wrap card" style={{ background: "linear-gradient(120deg, rgba(46,242,196,0.14), rgba(58,160,255,0.12), rgba(164,92,255,0.18))" }}>
          <div className="spread">
            <div>
              <h2 className="display" style={{ margin: 0 }}>See an allowed trade and a blocked trade side by side</h2>
              <p className="muted" style={{ margin: "8px 0 0" }}>Run the agent, push it past the cap, and follow the trail on HCS.</p>
            </div>
            <Link className="btn violet" href="/audit">
              Open the audit trail
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
