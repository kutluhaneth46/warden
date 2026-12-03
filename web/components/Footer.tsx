import { LINKS, REPO } from "@/lib/config";
import { GitHubIcon, GlobeIcon, TelegramIcon, XIcon } from "./Icons";

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <div>
          <div style={{ color: "var(--text)", fontWeight: 700 }}>
            Developed by{" "}
            <a href={LINKS.x} target="_blank" rel="noreferrer" style={{ color: "var(--mint)", textDecoration: "none" }}>
              KutluhanEth
            </a>
          </div>
          <div className="dim" style={{ fontSize: 13.5 }}>
            A guarded DeFi agent on Hedera testnet, built for ETHGlobal Agentic Markets.{" "}
            <a href={REPO} target="_blank" rel="noreferrer">
              Source
            </a>
          </div>
        </div>
        <div className="social">
          <a href={LINKS.x} target="_blank" rel="noreferrer" aria-label="KutluhanEth on X">
            <XIcon />
          </a>
          <a href={LINKS.telegram} target="_blank" rel="noreferrer" aria-label="KutluhanEth on Telegram">
            <TelegramIcon />
          </a>
          <a href={LINKS.github} target="_blank" rel="noreferrer" aria-label="KutluhanEth on GitHub">
            <GitHubIcon />
          </a>
          <a href={LINKS.site} target="_blank" rel="noreferrer" aria-label="kutluhaneth.com">
            <GlobeIcon />
          </a>
        </div>
      </div>
    </footer>
  );
}
