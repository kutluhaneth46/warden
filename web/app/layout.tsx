import type { Metadata, Viewport } from "next";
import { Space_Grotesk, Manrope, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";

const display = Space_Grotesk({ subsets: ["latin"], variable: "--font-display", weight: ["500", "600", "700"] });
const body = Manrope({ subsets: ["latin"], variable: "--font-body" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", weight: ["400", "600"] });

export const metadata: Metadata = {
  metadataBase: new URL("https://warden.kutluhaneth.com"),
  title: { default: "Warden · guarded DeFi agent on Hedera", template: "%s · Warden" },
  description:
    "Warden lets an autonomous trading agent work inside an onchain mandate on Hedera. The owner sets the per trade cap, daily budget, approval threshold and allowlists, the vault enforces them, and every decision is written to HCS.",
  openGraph: {
    title: "Warden · the agent decides, the vault enforces",
    description: "A guarded DeFi agent on Hedera with onchain spending limits and an HCS audit trail.",
    type: "website",
  },
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { themeColor: "#04102a", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <Header />
        <main>{children}</main>
        <Footer />
      </body>
    </html>
  );
}
