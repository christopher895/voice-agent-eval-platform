"use client";
// Top navigation. A client component only so the current section can be marked.
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS: { href: string; label: string; match: string[] }[] = [
  { href: "/", label: "Dashboard", match: ["/runs", "/traces"] },
  { href: "/compare", label: "Compare", match: ["/compare"] },
  { href: "/scenarios", label: "Test cases", match: ["/scenarios"] },
  { href: "/label", label: "Label", match: ["/label"] },
  { href: "/calibration", label: "Trust the scores?", match: ["/calibration"] },
];

export function Nav() {
  const path = usePathname() ?? "/";
  return (
    <nav aria-label="Sections">
      {LINKS.map((l) => {
        const active = path === l.href || l.match.some((m) => path === m || path.startsWith(`${m}/`));
        return (
          <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
