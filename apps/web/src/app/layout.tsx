import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import Link from "next/link";
import { config } from "@keyturn/sdk";
import { WalletProvider } from "@/lib/wallet";
import { Header } from "@/components/Header";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", variable: "--font-serif" });

const description =
  "A stablecoin checkout for digital goods, for people and AI agents. You pay in tUSD8 on QDay Aevum; the payment completes only when delivery is proven.";

export const metadata: Metadata = {
  title: { default: "Keyturn — stablecoin checkout for digital goods", template: "%s — Keyturn" },
  description,
  openGraph: { title: "Keyturn — a payment that completes only when delivery is proven", description, type: "website" },
};

export const viewport: Viewport = { themeColor: "#0d1b2a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${serif.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <WalletProvider>
          <Header />
          <main id="main">{children}</main>
        </WalletProvider>
        <footer className="footer">
          <div className="wrap">
            <div className="stack" style={{ gap: 10 }}>
              <strong style={{ color: "var(--paper)" }}>Keyturn</strong>
              <p>A stablecoin checkout for digital goods, for people and AI agents. Testnet only. Unaudited hackathon code: do not send real funds.</p>
              <p className="small">
                Dispute design after FairSwap (Dziembowski, Eckey, Faust, 2018). Built for the QDay Aevum Builder Challenge. MIT licence.
              </p>
            </div>
            <div>
              <h3>Use it</h3>
              <ul>
                <li><Link href="/browse">Buy a file</Link></li>
                <li><Link href="/sell">List a file</Link></li>
                <li><Link href="/agents">Set an agent limit</Link></li>
                <li><Link href="/activity">On-chain activity</Link></li>
              </ul>
            </div>
            <div>
              <h3>Check it</h3>
              <ul>
                <li><a href={config.addressUrl(config.keyturnAddress)} target="_blank" rel="noreferrer">Keyturn contract ↗</a></li>
                <li><a href={config.addressUrl(config.receiptAddress)} target="_blank" rel="noreferrer">Receipt contract ↗</a></li>
                <li><a href="https://github.com/Edcode-bot/keyturn" target="_blank" rel="noreferrer">Source on GitHub ↗</a></li>
                <li><a href={config.links.faucet} target="_blank" rel="noreferrer">Testnet faucet ↗</a></li>
              </ul>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
