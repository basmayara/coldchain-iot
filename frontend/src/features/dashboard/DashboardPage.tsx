import { useState } from "react";
import { Link } from "react-router-dom";
import ErrorBox from "../../components/ErrorBox";
import KpiCard from "../../components/KpiCard";
import Spinner from "../../components/Spinner";
import StatusBadge from "../../components/StatusBadge";
import { REFRESH_SECONDS, useInterval } from "../../hooks/useInterval";
import { useAsync } from "../../hooks/useAsync";
import { asArray } from "../../lib/array";
import { fmtNumber, timeAgo } from "../../lib/format";
import { listIncidents } from "../../services/incidents";
import { getDeviceStats, getOverview, getTimeseries } from "../../services/statistics";
import type { DeviceStats } from "../../types";
import IncidentTable from "../shared/IncidentTable";
import PageHeader from "../shared/PageHeader";
import MetricChart from "./MetricChart";

const RANGES = [
  { hours: 6, label: "6 h" },
  { hours: 24, label: "24 h" },
  { hours: 24 * 7, label: "7 days" },
];

export default function DashboardPage() {
  const [hours, setHours] = useState(24);
  const { data, error, loading, reload } = useAsync(
    async () => {
      const [overview, devices, series, incidents] = await Promise.all([
        getOverview(hours),
        getDeviceStats(hours),
        getTimeseries(hours),
        listIncidents({ active: true }),
      ]);
      return { overview, devices, series, incidents };
    },
    [hours],
  );
  useInterval(() => void reload(), REFRESH_SECONDS);

  const overview = data?.overview;
  const devices = asArray<DeviceStats>(data?.devices);

  return (
    <>
      <PageHeader
        title="Dashboard"
        actions={
          <div className="segmented" role="group" aria-label="Time range">
            {RANGES.map((r) => (
              <button
                key={r.hours}
                type="button"
                className={r.hours === hours ? "active" : ""}
                aria-pressed={r.hours === hours}
                onClick={() => setHours(r.hours)}
              >
                {r.label}
              </button>
            ))}
          </div>
        }
      />
      <ErrorBox message={error} onRetry={reload} />
      {loading && !data && <Spinner />}
      {overview && (
        <div className="kpi-grid">
          <KpiCard
            label="Devices online"
            value={`${overview.devices?.online ?? 0} / ${overview.devices?.total ?? 0}`}
            hint={`${overview.devices?.offline ?? 0} offline`}
          />
          <KpiCard label="Alerts not seen" value={overview.incidents?.open ?? 0} hint={`${overview.incidents?.acknowledged ?? 0} seen, still active`} />
          <KpiCard
            label="Compliance"
            value={fmtNumber(overview.measurements?.compliance_rate, 1, "%")}
            hint={`of ${overview.measurements?.count ?? 0} readings within thresholds`}
          />
          <KpiCard
            label="Avg temperature"
            value={fmtNumber(overview.temperature?.avg, 1, " °C")}
            hint={`min ${fmtNumber(overview.temperature?.min, 1)} · max ${fmtNumber(overview.temperature?.max, 1)}`}
          />
          <KpiCard
            label="Avg humidity"
            value={fmtNumber(overview.humidity?.avg, 1, " %")}
            hint={`min ${fmtNumber(overview.humidity?.min, 1)} · max ${fmtNumber(overview.humidity?.max, 1)}`}
          />
          <KpiCard label="Mean time to recover" value={fmtNumber(overview.incidents?.mttr_minutes, 0, " min")} hint="resolved incidents" />
        </div>
      )}

      {Boolean(overview?.incidents?.products_at_risk) && (
        <div role="alert" className="alert alert-risk">
          <span><strong>Products at risk.</strong> They stayed out of range too long. Check them before use.</span>
          <Link to="/incidents">View incidents</Link>
        </div>
      )}
      {data && (
        <div className="chart-grid">
          <MetricChart title="Average temperature per hour, by device" unit="°C" metric="temperature_avg" points={data.series} />
          <MetricChart title="Average humidity per hour, by device" unit="%" metric="humidity_avg" points={data.series} />
        </div>
      )}

      {data && (
        <section className="card">
          <h2>Devices</h2>
          {devices.length === 0 ? (
            <p className="muted">No devices assigned to you yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Status</th>
                    <th className="num">Temp now</th>
                    <th className="num">Humidity now</th>
                    <th className="num">Avg temp</th>
                    <th className="num">Compliance</th>
                    <th className="num">Active incidents</th>
                    <th>Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.device_id}>
                      <td><Link to={`/devices/${d.device_id}`}>{d.name}</Link></td>
                      <td><StatusBadge status={d.connectivity_status} /></td>
                      <td className="num">{fmtNumber(d.latest?.temperature, 1, " °C")}</td>
                      <td className="num">{fmtNumber(d.latest?.humidity, 1, " %")}</td>
                      <td className="num">{fmtNumber(d.temperature?.avg, 1, " °C")}</td>
                      <td className="num">{fmtNumber(d.compliance_rate, 1, "%")}</td>
                      <td className="num">{d.active_incidents}</td>
                      <td>{timeAgo(d.last_seen_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {data && (
        <section className="card">
          <h2>Active incidents</h2>
          <IncidentTable incidents={data.incidents} onChanged={reload} compact />
        </section>
      )}
    </>
  );
}
