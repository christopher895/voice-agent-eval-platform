import { SCENARIOS, scenarioSnapshot } from "@/lib/scenarios";
import { KindBadge, ScenarioCard, Tabs } from "../components";

export default async function ScenariosPage({ searchParams }: { searchParams: Promise<{ tab?: string; open?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "refill" ? "refill" : "scheduling";
  const count = (w: string) => SCENARIOS.filter((s) => s.workflow === w).length;
  const items = SCENARIOS.filter((s) => s.workflow === tab);
  return (
    <div className="stack">
      <h1>Test cases</h1>
      <Tabs base="/scenarios" current={tab} tabs={[{ id: "scheduling", label: "Scheduling", count: count("scheduling") }, { id: "refill", label: "Refills", count: count("refill") }]} />
      {items.map((s) => (
        <details key={s.id} id={s.id} className="scn-row" open={sp.open === s.id}>
          <summary><strong>{s.title}</strong> <KindBadge kind={s.kind} /> <span className="means">{s.successMeans}</span></summary>
          <ScenarioCard s={scenarioSnapshot(s)} />
        </details>
      ))}
    </div>
  );
}
