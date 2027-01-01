import { useState } from "react";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import { useAsync } from "../../hooks/useAsync";
import { api, downloadFile } from "../../lib/api";
import { asArray, totalCount } from "../../lib/array";
import { dayEnd, dayStart, fmtDate, fmtNumber } from "../../lib/format";
import { listDevices } from "../../services/devices";
import type { Device, Measurement } from "../../types";
import PageHeader from "../shared/PageHeader";

const PAGE_SIZE = 50;

export default function MeasurementsPage() {
  const [device, setDevice] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [failure, setFailure] = useState<string | null>(null);
  const filters = { device, since: dayStart(from), until: dayEnd(to) };
  const { data: devices } = useAsync(listDevices, []);
  const { data, error, loading, reload } = useAsync(
    () => api.get<unknown>("/measurements/", { ...filters, page, page_size: PAGE_SIZE }),
    [device, from, to, page],
  );
  const names = new Map(asArray<Device>(devices).map((d) => [d.id, d.name]));
  const rows = asArray<Measurement>(data);
  const total = totalCount(data);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const change = (set: (v: string) => void) => (value: string) => { set(value); setPage(1); };

  return (
    <>
      <PageHeader
        title="Measurement history"
        actions={
          <div className="filters">
            <select aria-label="Device" value={device} onChange={(e) => change(setDevice)(e.target.value)}>
              <option value="">All devices</option>
              {asArray<Device>(devices).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <label>From <input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} /></label>
            <label>To <input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} /></label>
            <button
              type="button"
              className="btn"
              onClick={() => downloadFile("/measurements/export/", "measurements.csv", filters).then(() => setFailure(null), (e: Error) => setFailure(e.message))}
            >
              Export CSV
            </button>
          </div>
        }
      />
      <ErrorBox message={failure ?? error} onRetry={reload} />
      {loading && !data ? <Spinner /> : (
        <section className="card">
          {rows.length === 0 ? <p className="muted">No measurements for this choice.</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Device</th><th>Recorded</th><th>Received</th><th className="num">Temperature</th><th className="num">Humidity</th></tr></thead>
                <tbody>
                  {rows.map((m) => (
                    <tr key={m.id}>
                      <td>{names.get(m.device) ?? m.device_uid}</td>
                      <td>{fmtDate(m.recorded_at)}</td>
                      <td>{fmtDate(m.received_at)}</td>
                      <td className="num">{fmtNumber(m.temperature, 1, " °C")}</td>
                      <td className="num">{fmtNumber(m.humidity, 1, " %")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="row" style={{ marginTop: 14, justifyContent: "space-between" }}>
            <span className="muted small">{total} readings · page {page} of {pages}</span>
            <span className="row">
              <button type="button" className="btn btn-small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button type="button" className="btn btn-small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </span>
          </div>
        </section>
      )}
    </>
  );
}
