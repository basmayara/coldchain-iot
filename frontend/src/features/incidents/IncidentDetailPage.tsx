import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import StatusBadge from "../../components/StatusBadge";
import { useAsync } from "../../hooks/useAsync";
import { useInterval } from "../../hooks/useInterval";
import { asArray } from "../../lib/array";
import { fmtDate, fmtNumber, INCIDENT_LABELS } from "../../lib/format";
import {
  acknowledgeIncident, assignIncident, getIncident, incidentReadings, listAssignees, listEvents, listMessages,
  resolveIncident, startWork,
} from "../../services/incidents";
import type { UserBrief } from "../../types";
import { useAuth } from "../auth/AuthContext";
import PageHeader from "../shared/PageHeader";
import Discussion from "./Discussion";
import DoctorCard from "./DoctorCard";

export default function IncidentDetailPage() {
  const { id = "" } = useParams();
  const { hasRole } = useAuth();
  const canManage = hasRole("admin", "supervisor");
  const [tab, setTab] = useState<"timeline" | "readings">("timeline");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { data, error, loading, reload } = useAsync(async () => {
    const [incident, messages, events, readings] = await Promise.all([
      getIncident(id), listMessages(id), listEvents(id), incidentReadings(id),
    ]);
    return { incident, messages, events, readings };
  }, [id]);
  const { data: people } = useAsync(async () => (canManage ? listAssignees(Number(id)) : []), [id, canManage]);
  useInterval(() => void reload(), 10);

  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox message={error ?? "Incident not found"} onRetry={reload} />;
  const { incident } = data;
  const active = incident.status !== "resolved";

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      await reload();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={`${incident.reference} · ${INCIDENT_LABELS[incident.kind] ?? incident.kind}`}
        actions={<><StatusBadge status={incident.severity} /><StatusBadge status={incident.status} /></>}
      />
      <ErrorBox message={failure ?? error} />
      {incident.products_at_risk && (
        <div role="alert" className="alert alert-risk">
          <span><strong>Products at risk.</strong> They stayed out of range too long. Check them before use.</span>
        </div>
      )}
      <div className="detail-grid">
        <div className="stack">
          <DoctorCard incident={incident} onChanged={reload} />
          <section className="card details">
            <h2>Summary</h2>
            <dl>
              <dt>Device</dt><dd><Link to={`/devices/${incident.device}`}>{incident.device_name}</Link></dd>
              <dt>What happened</dt><dd>{incident.message || "—"}</dd>
              <dt>Worst value / limit</dt><dd>{incident.kind === "offline" ? "—" : `${fmtNumber(incident.peak_value)} / ${fmtNumber(incident.threshold)}`}</dd>
              <dt>Opened</dt><dd>{fmtDate(incident.opened_at)}</dd>
              <dt>Duration</dt><dd>{fmtNumber(incident.duration_minutes, 0, " min")}</dd>
              <dt>Assigned to</dt><dd>{incident.assigned_to?.username ?? "Team of this device"}</dd>
              {incident.comment && <><dt>Resolution note</dt><dd>{incident.comment}</dd></>}
            </dl>
          </section>
          <section className="card">
            <div className="segmented" role="group" aria-label="Details" style={{ marginBottom: 16 }}>
              <button type="button" className={tab === "timeline" ? "active" : ""} aria-pressed={tab === "timeline"} onClick={() => setTab("timeline")}>Timeline</button>
              <button type="button" className={tab === "readings" ? "active" : ""} aria-pressed={tab === "readings"} onClick={() => setTab("readings")}>Readings</button>
            </div>
            {tab === "timeline" ? (
              <ol className="timeline">
                {data.events.map((e) => (
                  <li key={e.id}>
                    <div>{e.text}</div>
                    <span className="muted small">{fmtDate(e.at)}{e.actor && ` · ${e.actor.username}`}</span>
                  </li>
                ))}
                {data.events.length === 0 && <li className="muted">This incident is older than the timeline.</li>}
              </ol>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 380, overflowY: "auto" }}>
                <table>
                  <thead><tr><th>Time</th><th className="num">Temperature</th><th className="num">Humidity</th></tr></thead>
                  <tbody>
                    {data.readings.map((m) => (
                      <tr key={m.id}>
                        <td>{fmtDate(m.recorded_at)}</td>
                        <td className="num">{fmtNumber(m.temperature, 1, " °C")}</td>
                        <td className="num">{fmtNumber(m.humidity, 1, " %")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
        <div className="stack">
          <section className="card" aria-label="Response">
            <h2>Response</h2>
            {incident.acknowledged_at ? (
              <p>✓ Seen by {incident.acknowledged_by?.username ?? "a former user"}, {fmtDate(incident.acknowledged_at)}</p>
            ) : active ? (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => acknowledgeIncident(incident.id))}>
                Mark as seen
              </button>
            ) : (
              <p className="muted">Closed before anyone marked it as seen.</p>
            )}
            {incident.work_started_at && <p>✓ Work started, {fmtDate(incident.work_started_at)}</p>}
            {incident.status === "acknowledged" && !incident.work_started_at && (
              <button type="button" className="btn" disabled={busy} onClick={() => run(() => startWork(incident.id))}>Start work</button>
            )}
            {incident.resolved_at && (
              <p>✓ {incident.auto_resolved ? "Back to normal" : `Resolved by ${incident.resolved_by?.username ?? "a former user"}`}, {fmtDate(incident.resolved_at)}</p>
            )}
            {active && canManage && (
              <>
                <label style={{ marginTop: 16 }}>
                  Assign to
                  <select
                    value={incident.assigned_to?.id ?? ""}
                    disabled={busy}
                    onChange={(e) => e.target.value && run(() => assignIncident(incident.id, Number(e.target.value)))}
                  >
                    <option value="">Team of this device</option>
                    {asArray<UserBrief>(people).map((p) => <option key={p.id} value={p.id}>{p.username} ({p.role})</option>)}
                  </select>
                </label>
                <label style={{ margin: "14px 0 10px" }}>
                  Resolution note (optional)
                  <input value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
                </label>
                <button type="button" className="btn" disabled={busy} onClick={() => run(() => resolveIncident(incident.id, note.trim()))}>
                  Resolve incident
                </button>
              </>
            )}
          </section>
          <Discussion incidentId={incident.id} messages={data.messages} onSent={reload} />
        </div>
      </div>
    </>
  );
}
