import { useState } from "react";
import ErrorBox from "../../components/ErrorBox";
import KpiCard from "../../components/KpiCard";
import Spinner from "../../components/Spinner";
import StatusBadge from "../../components/StatusBadge";
import { useAsync } from "../../hooks/useAsync";
import { asArray } from "../../lib/array";
import { fmtNumber, timeAgo } from "../../lib/format";
import { getReport } from "../../services/statistics";
import type { Report } from "../../types";
import PageHeader from "../shared/PageHeader";

const RANGES = [{ hours: 24, label: "24 h" }, { hours: 24 * 7, label: "7 days" }, { hours: 24 * 30, label: "30 days" }];

function Bars({ title, rows }: { title: string; rows: { label: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="card">
      <h2>{title}</h2>
      {rows.length === 0 ? <p className="muted">No incidents in this period.</p> : (
        <div className="bars">
          {rows.map((r) => (
            <div key={r.label} style={{ display: "contents" }}>
              <span>{r.label}</span>
              <span className="bar" style={{ width: `${(r.count / max) * 100}%` }} />
              <strong>{r.count}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default function ReportsPage() {
  const [hours, setHours] = useState(24 * 7);
  const { data, error, loading, reload } = useAsync(() => getReport(hours), [hours]);
  const totals = data?.totals;
  const ai = data?.doctor;

  return (
    <>
      <PageHeader
        title="Reports"
        actions={
          <>
            <div className="segmented" role="group" aria-label="Period">
              {RANGES.map((r) => (
                <button key={r.hours} type="button" className={r.hours === hours ? "active" : ""} aria-pressed={r.hours === hours} onClick={() => setHours(r.hours)}>{r.label}</button>
              ))}
            </div>
            <button type="button" className="btn" onClick={() => window.print()}>Print or save as PDF</button>
          </>
        }
      />
      <ErrorBox message={error} onRetry={reload} />
      {loading && !data && <Spinner />}
      {data && totals && (
        <>
          <div className="kpi-grid">
            <KpiCard label="Incidents" value={totals.incidents} hint={`${totals.resolved} resolved`} />
            <KpiCard label="Not seen" value={totals.not_seen} hint={`${totals.escalated} escalated`} />
            <KpiCard label="Time to be seen" value={fmtNumber(totals.minutes_to_seen, 0, " min")} hint="average" />
            <KpiCard label="Time to resolve" value={fmtNumber(totals.minutes_to_resolve, 0, " min")} hint="average" />
            <KpiCard label="Products at risk" value={totals.products_at_risk} hint="incidents past the time limit" />
          </div>
          <div className="chart-grid">
            <Bars title="Incidents by day" rows={asArray<Report["by_day"][number]>(data.by_day).map((r) => ({ label: r.day, count: r.count }))} />
            <Bars title="Causes found by the Incident Doctor" rows={asArray<Report["by_cause"][number]>(data.by_cause).map((r) => ({ label: r.cause, count: r.count }))} />
          </div>
          <section className="card">
            <h2>Sensor health</h2>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Sensor</th><th>Status</th><th>Last reading</th><th className="num">Readings</th><th className="num">Disconnections</th></tr></thead>
                <tbody>
                  {asArray<Report["sensors"][number]>(data.sensors).map((s) => (
                    <tr key={s.device_id}>
                      <td>{s.name}</td><td><StatusBadge status={s.connectivity_status} /></td><td>{timeAgo(s.last_seen_at)}</td>
                      <td className="num">{s.readings}</td><td className="num">{s.disconnections}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card">
            <h2>Response by person</h2>
            {data.by_person.length === 0 ? <p className="muted">Nobody has marked an alert as seen in this period.</p> : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Person</th><th className="num">Alerts seen</th><th className="num">Average time to see</th></tr></thead>
                  <tbody>
                    {data.by_person.map((p) => (
                      <tr key={p.username}><td>{p.username}</td><td className="num">{p.seen}</td><td className="num">{fmtNumber(p.minutes_to_seen, 0, " min")}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {ai && (
            <section className="card">
              <h2>How the Incident Doctor learns</h2>
              <p>
                {ai.algorithm} model, trained on {ai.simulated_examples} simulated incidents and {ai.confirmed_examples} real
                answers from your team. {ai.agreement_rate === null
                  ? "Nobody has confirmed a diagnosis yet."
                  : `Your team agreed with it in ${ai.agreement_rate}% of ${ai.answers} answers.`}
              </p>
            </section>
          )}
        </>
      )}
    </>
  );
}
