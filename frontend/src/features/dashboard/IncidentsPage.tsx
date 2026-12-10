import { useState } from "react";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import { useAsync } from "../../hooks/useAsync";
import { REFRESH_SECONDS, useInterval } from "../../hooks/useInterval";
import { INCIDENT_LABELS } from "../../lib/format";
import { listIncidents } from "../../services/incidents";
import IncidentTable from "../shared/IncidentTable";
import PageHeader from "../shared/PageHeader";

export default function IncidentsPage() {
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const { data, error, loading, reload } = useAsync(() => listIncidents({ status, kind }), [status, kind]);
  useInterval(() => void reload(), REFRESH_SECONDS);

  return (
    <>
      <PageHeader
        title="Incidents"
        actions={
          <div className="filters">
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
            </select>
            <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(INCIDENT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
        }
      />
      <ErrorBox message={error} onRetry={reload} />
      {loading && !data ? <Spinner /> : (
        <section className="card">
          <IncidentTable incidents={data} onChanged={reload} />
        </section>
      )}
    </>
  );
}
