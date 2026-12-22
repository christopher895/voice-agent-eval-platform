import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { Nav } from "./nav";

export const metadata: Metadata = {
  title: "Voice Agent Eval",
  description: "Evaluation platform for a healthcare voice agent",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/" className="brand">
              Voice Agent Eval
            </Link>
            <Nav />
            <span className="topnote">Synthetic data only</span>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
