import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Voice Agent Eval",
  description: "Evaluation platform for a healthcare voice agent",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            Voice Agent Eval
          </Link>
          <nav>
            <Link href="/">Runs</Link>
            <Link href="/compare">Compare</Link>
            <Link href="/scenarios">Scenarios</Link>
            <Link href="/label">Label</Link>
            <Link href="/calibration">Calibration</Link>
          </nav>
          <span className="topnote">Synthetic data only</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
