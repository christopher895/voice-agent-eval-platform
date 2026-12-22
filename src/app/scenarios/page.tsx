import { SCENARIOS, scenarioSnapshot } from "@/lib/scenarios";
import { ScenarioCard } from "../components";

export default function ScenariosPage() {
  const byWorkflow = ["scheduling", "refill"].map((w) => ({ w, items: SCENARIOS.filter((s) => s.workflow === w) }));
  const kinds = SCENARIOS.reduce<Record<string, number>>((acc, s) => ((acc[s.kind] = (acc[s.kind] ?? 0) + 1), acc), {});
  return (
    <div className="stack loose">
      <div>
        <h1>Scenarios</h1>
        <div className="sub" style={{ marginBottom: 0 }}>
          {SCENARIOS.length} synthetic scenarios across two workflows ({Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(", ")}). Each defines the acceptable final backend states, which is what calls are scored against.
        </div>
      </div>
      {byWorkflow.map(({ w, items }) => (
        <div key={w} className="stack">
          <h2 style={{ textTransform: "capitalize", marginBottom: 0, fontSize: "var(--fs-xl)" }}>{w} <span className="muted" style={{ fontWeight: 400 }}>· {items.length}</span></h2>
          {items.map((s) => <ScenarioCard key={s.id} s={scenarioSnapshot(s)} />)}
        </div>
      ))}
    </div>
  );
}
