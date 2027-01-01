import { useState } from "react";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import { useAsync } from "../../hooks/useAsync";
import { REFRESH_SECONDS, useInterval } from "../../hooks/useInterval";
import { INCIDENT_LABELS } from "../../lib/format";
import { downloadFile } from "../../lib/api";
import { dayEnd, dayStart } from "../../lib/format";
import { listIncidents } from "../../services/incidents";
import IncidentTable from "../shared/IncidentTable";
import PageHeader from "../shared/PageHeader";

export default function IncidentsPage() {
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);
  const query = { status, kind, search, since: dayStart(from), until: dayEnd(to) };
  const { data, error, loading, reload } = useAsync(() => listIncidents(query), [status, kind, search, from, to]);
  useInterval(() => void reload(), REFRESH_SECONDS);

  return (
    <>
      <PageHeader
        title="Incident journal"
        actions={
          <div className="filters">
            <input type="search" placeholder="Search…" aria-label="Search incidents" value={search} onChange={(e) => setSearch(e.target.value)} />
            <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="open">Not seen</option>
              <option value="acknowledged">Seen</option>
              <option value="resolved">Resolved</option>
            </select>
            <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(INCIDENT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              onClick={() => downloadFile("/incidents/export/", "incidents.csv", query).then(() => setExportError(null), (e: Error) => setExportError(e.message))}
            >
              Export CSV
            </button>
          </div>
        }
      />
      <ErrorBox message={error ?? exportError} onRetry={reload} />
      {loading && !data ? <Spinner /> : (
        <section className="card">
          <IncidentTable incidents={data} onChanged={reload} />
        </section>
      )}
    </>
  );
}
