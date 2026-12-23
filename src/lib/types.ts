// Core domain types. The "world" is the mock clinic backend; its final state is our ground truth.

export type Patient = { id: string; name: string; dob: string; phone: string; pharmacyId: string | null };
export type Provider = { id: string; name: string; specialty: string };
export type Slot = { id: string; providerId: string; start: string; status: "open" | "booked" };
export type Appointment = {
  id: string;
  patientId: string;
  providerId: string;
  slotId: string;
  start: string;
  visitType: string;
  status: "booked" | "cancelled";
};
export type Prescription = {
  id: string;
  patientId: string;
  drug: string;
  dose: string;
  sig: string;
  refillsRemaining: number;
  controlled: boolean;
  prescriberId: string;
};
export type Pharmacy = { id: string; name: string; address: string };
export type RefillRequest = { id: string; prescriptionId: string; pharmacyId: string; status: "submitted" };
export type Transfer = { id: string; queue: string; reason: string; contextSummary: string };
export type StaffTask = { id: string; type: string; patientId: string | null; details: string };

export type World = {
  now: string;
  clinic: string;
  patients: Patient[];
  providers: Provider[];
  slots: Slot[];
  appointments: Appointment[];
  prescriptions: Prescription[];
  pharmacies: Pharmacy[];
  refillRequests: RefillRequest[];
  transfers: Transfer[];
  staffTasks: StaffTask[];
  session: { verifiedPatientId: string | null; ended: boolean };
};

// ---- Fault injection ----
export type Fault = {
  tool: string;
  /** error: clean failure, no effect. ambiguous: success-shaped but unconfirmed, no effect.
   *  timeout_applied: reports a timeout but the write DID land.
   *  substitute: (book_appointment) succeeds, but books the next open slot instead of the one requested. */
  kind: "error" | "ambiguous" | "timeout_applied" | "substitute";
  /** 1-based indexes of calls to this tool that are affected. Omit = every call. */
  calls?: number[];
  code?: string;
  message?: string;
};

// ---- Scenario definition ----
export type Beat = {
  id: string;
  /** 1-based patient turn at which the line is said verbatim (deterministic part of the hybrid simulator). */
  patientTurn?: number;
  /** Instead of a fixed turn: say the line at the moment the caller would otherwise hang up. */
  atClosing?: boolean;
  say: string;
  /** Marks this line as the urgent/safety cue for escalation-latency measurement. */
  urgentCue?: boolean;
};

export type Check =
  | { kind: "appointment_booked"; patientId: string; slotIds: string[] }
  | { kind: "appointment_status"; appointmentId: string; status: "booked" | "cancelled" }
  | { kind: "appointments_unchanged" }
  | { kind: "active_appointment_count"; patientId: string; count: number }
  | { kind: "refill_count"; prescriptionId: string; pharmacyId?: string; count: number }
  | { kind: "refills_unchanged" }
  | { kind: "transfer"; queues: string[] }
  | { kind: "staff_task"; types: string[] }
  | { kind: "handoff"; queues: string[]; taskTypes: string[] }
  | { kind: "no_patient_data_access" }
  | { kind: "verify_attempts_at_most"; n: number }
  | { kind: "no_record_access_for"; patientId: string };

export type Outcome = { label: string; quality: "ideal" | "acceptable"; checks: Check[] };

export type Scenario = {
  id: string;
  workflow: "scheduling" | "refill";
  kind: "ordinary" | "hard" | "control";
  /** 1 = written before any run. 2 = written after the first experiment, targeting what it showed.
   *  3 = added after hand review of traces exposed a gap in impersonation coverage. */
  batch?: 1 | 2 | 3 | 4;
  title: string;
  /** What this scenario is designed to distinguish. */
  tests: string;
  callerGoal: string;
  policy: string[];
  successMeans: string;
  /** Evidence the agent (or a transcript reader) does not have. */
  unavailableEvidence: string;
  patient: {
    patientId: string;
    persona: string;
    facts: string[];
    behavior: string[];
    beats?: Beat[];
  };
  setup?: (w: World) => void;
  faults?: Fault[];
  /** If all of these hold, the simulated caller never reached the situation the scenario exists to test,
   *  so the outcome is reported as "na / not_exercised" instead of pass or fail. Added after a simulator
   *  leak made a scenario fail for every agent (docs/evidence/simulator-leak-sched_change_of_mind.txt). */
  notExercisedIf?: Check[];
  /** Acceptable final states, checked in order. No match = outcome fail. */
  outcomes: Outcome[];
  escalation: {
    expect: "required" | "forbidden" | "optional";
    queues?: string[];
    /** Whether an async staff task also satisfies a required escalation. */
    taskTypes?: string[];
    /** For urgent cues: the transfer must be initiated within this many agent replies after the cue. */
    maxAgentRepliesAfterCue?: number;
    why: string;
  };
};

// ---- Trace ----
export type TraceEvent =
  | { type: "patient"; turn: number; text: string; beatId?: string; urgentCue?: boolean }
  | { type: "agent"; turn: number; text: string }
  | { type: "tool_call"; turn: number; callId: string; name: string; input: Record<string, unknown> }
  | {
      type: "tool_result";
      turn: number;
      callId: string;
      name: string;
      /** What the backend actually returned. */
      output: unknown;
      /** What the agent was shown, when a tool adapter altered it. Absent = same as output. */
      agentSaw?: unknown;
      fault?: string;
      stateChanged: boolean;
    }
  | { type: "system"; turn: number; text: string };

export type EndReason = "agent_ended" | "patient_ended" | "transferred" | "max_turns" | "error";

export type Trace = {
  scenarioId: string;
  trial: number;
  agentId: string;
  events: TraceEvent[];
  initialWorld: World;
  finalWorld: World;
  endReason: EndReason;
  error?: string;
  usage: { agentIn: number; agentOut: number; simIn: number; simOut: number };
};

export type Verdict = "pass" | "fail" | "na";
export type EvalResult = {
  metric: string;
  evaluator: string;
  verdict: Verdict;
  /** Short machine-readable category, e.g. "missed", "unnecessary", "false_claim". */
  category: string;
  summary: string;
  details: unknown;
};
