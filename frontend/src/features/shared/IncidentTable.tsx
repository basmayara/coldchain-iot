import { useState } from "react";
import { Link } from "react-router-dom";
import StatusBadge from "../../components/StatusBadge";
import { asArray } from "../../lib/array";
import { fmtDate, fmtNumber, INCIDENT_LABELS } from "../../lib/format";
import { acknowledgeIncident, resolveIncident } from "../../services/incidents";
import type { Incident } from "../../types";
import { useAuth } from "../auth/AuthContext";

interface Props {
  incidents: Incident[] | undefined | null;
  onChanged?: () => void;
  compact?: boolean;
}

export default function IncidentTable({ incidents, onChanged, compact = false }: Props) {
  const { hasRole } = useAuth();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = asArray<Incident>(incidents);

  async function run(id: number, action: "ack" | "resolve") {
    setBusy(id);
    setError(null);
    try {
      if (action === "ack") await acknowledgeIncident(id);
      else await resolveIncident(id);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  if (rows.length === 0) return <p className="muted">No incidents to show.</p>;

  return (
    <>
      {error && <div role="alert" className="alert alert-error">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Incident</th>
              <th>Status</th>
              <th>Device</th>
              <th>Type</th>
              <th>Probable cause</th>
              {!compact && <th>Peak / threshold</th>}
              <th>Opened</th>
              {!compact && <th>Duration</th>}
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((incident) => (
              <tr key={incident.id}>
                <td><Link to={`/incidents/${incident.id}`}>{incident.reference ?? `#${incident.id}`}</Link></td>
                <td><StatusBadge status={incident.status} /></td>
                <td>{incident.device_name}</td>
                <td title={incident.message}>{INCIDENT_LABELS[incident.kind] ?? incident.kind}</td>
                <td>{incident.diagnosis?.feedback_label || incident.diagnosis?.cause_label || "—"}</td>
                {!compact && (
                  <td className="num">
                    {incident.kind === "offline"
                      ? "—"
                      : `${fmtNumber(incident.peak_value)} / ${fmtNumber(incident.threshold)}`}
                  </td>
                )}
                <td>{fmtDate(incident.opened_at)}</td>
                {!compact && <td className="num">{fmtNumber(incident.duration_minutes, 0, " min")}</td>}
                <td className="actions">
                  {incident.status === "open" && (
                    <button type="button" className="btn btn-small" disabled={busy === incident.id} onClick={() => run(incident.id, "ack")}>
                      Mark as seen
                    </button>
                  )}
                  {incident.status !== "resolved" && hasRole("admin", "supervisor") && (
                    <button type="button" className="btn btn-small" disabled={busy === incident.id} onClick={() => run(incident.id, "resolve")}>
                      Resolve
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
