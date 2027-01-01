import { useState } from "react";
import { CAUSE_LABELS } from "../../lib/format";
import { answerDiagnosis } from "../../services/incidents";
import type { Incident } from "../../types";

/** The AI suggestion: probable cause, why, what to do, and a way to correct it. */
export default function DoctorCard({ incident, onChanged }: { incident: Incident; onChanged: () => Promise<void> }) {
  const [correcting, setCorrecting] = useState(false);
  const [cause, setCause] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = incident.diagnosis;
  if (!d) return null;
  const known = d.cause !== "unknown";

  async function answer(value: string) {
    setBusy(true);
    setError(null);
    try {
      await answerDiagnosis(incident.id, value);
      setCorrecting(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card doctor" aria-label="Incident Doctor">
      <h2>Incident Doctor (AI)</h2>
      <p className="doctor-cause">
        {d.cause_label}
        {d.confidence !== null && <span className="muted small"> · {Math.round(d.confidence * 100)}% likely</span>}
      </p>
      <p className="muted">{d.explanation}</p>
      <div className="doctor-action"><strong>What to do:</strong> {d.action}</div>
      {d.alternatives.length > 0 && (
        <p className="muted small">
          Also possible: {d.alternatives.map((a) => `${a.label} (${Math.round(a.confidence * 100)}%)`).join(", ")}
        </p>
      )}
      {d.feedback_at && !correcting ? (
        <p className="row">
          <span>
            {d.feedback_cause === d.cause ? "Confirmed" : <>Real cause: <strong>{d.feedback_label}</strong>, corrected</>}
            {" "}by {d.feedback_by?.username ?? "a former user"}. The AI learns from this answer.
          </span>
          <button type="button" className="btn btn-small" onClick={() => setCorrecting(true)}>Change</button>
        </p>
      ) : correcting || !known ? (
        <div className="row">
          <select aria-label="Real cause" value={cause} onChange={(e) => setCause(e.target.value)}>
            <option value="">What was the real cause?</option>
            {Object.entries(CAUSE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <button type="button" className="btn btn-primary" disabled={!cause || busy} onClick={() => answer(cause)}>Save</button>
          {correcting && <button type="button" className="btn" onClick={() => setCorrecting(false)}>Cancel</button>}
        </div>
      ) : (
        <div className="row">
          <span>Is this right?</span>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => answer(d.cause)}>Yes, correct</button>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => setCorrecting(true)}>No, another cause</button>
        </div>
      )}
      {error && <p role="alert" className="text-error small">{error}</p>}
    </section>
  );
}
