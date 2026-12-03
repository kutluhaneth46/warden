"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "./Logo";

const NAV = [
  ["/owner", "Owner console"],
  ["/agent", "Agent console"],
  ["/audit", "Audit trail"],
  ["/how", "How it works"],
] as const;

export function Header() {
  const path = usePathname();
  return (
    <header className="top">
      <div className="wrap">
        <Link href="/" className="brand display" aria-label="Warden home">
          <Logo />
          Warden
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className={path?.startsWith(href) ? "on" : ""}>
              {label}
            </Link>
          ))}
        </nav>
        <span className="net-pill">
          <span className="live-dot" /> Hedera testnet
        </span>
      </div>
    </header>
  );
}
