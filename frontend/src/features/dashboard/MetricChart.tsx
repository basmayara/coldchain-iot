import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { asArray } from "../../lib/array";
import { fmtHour } from "../../lib/format";
import type { TimeseriesPoint } from "../../types";

const MAX_SERIES = 8; // categorical slots; never generate extra hues

interface Props {
  title: string;
  unit: string;
  metric: "temperature_avg" | "humidity_avg";
  points: TimeseriesPoint[] | undefined;
}

/** One measure per chart (no dual axes); one line per device, colored by device identity. */
export default function MetricChart({ title, unit, metric, points }: Props) {
  const rows = asArray<TimeseriesPoint>(points);
  const devices = Array.from(new Map(rows.map((p) => [p.device_id, p.device_name])).entries()).sort(
    (a, b) => a[0] - b[0],
  );
  const shown = devices.slice(0, MAX_SERIES);

  const byBucket = new Map<string, Record<string, number | string | null>>();
  rows.forEach((p) => {
    const row = byBucket.get(p.bucket) ?? { bucket: p.bucket };
    row[`d${p.device_id}`] = p[metric];
    byBucket.set(p.bucket, row);
  });
  const data = Array.from(byBucket.values()).sort((a, b) => String(a.bucket).localeCompare(String(b.bucket)));

  return (
    <section className="card chart-card" aria-label={title}>
      <h2>{title}</h2>
      {data.length === 0 ? (
        <p className="muted">No measurements in this period.</p>
      ) : (
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis
                dataKey="bucket"
                tickFormatter={(v: string) => fmtHour(v)}
                stroke="var(--text-secondary)"
                tick={{ fontSize: 12 }}
                minTickGap={24}
              />
              <YAxis unit={unit} stroke="var(--text-secondary)" tick={{ fontSize: 12 }} width={56} />
              <Tooltip
                labelFormatter={(v) => fmtHour(String(v))}
                formatter={(value) => (typeof value === "number" ? `${value.toFixed(1)}${unit}` : String(value))}
                contentStyle={{ background: "var(--surface-1)", border: "1px solid var(--border)", color: "var(--text-primary)" }}
              />
              {shown.length > 1 && (
                <Legend
                  wrapperStyle={{ fontSize: 13 }}
                  formatter={(value) => <span style={{ color: "var(--text-primary)" }}>{value}</span>}
                />
              )}
              {shown.map(([id, name], index) => (
                <Line
                  key={id}
                  type="monotone"
                  dataKey={`d${id}`}
                  name={name}
                  stroke={`var(--series-${index + 1})`}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface-1)" }}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {devices.length > MAX_SERIES && (
        <p className="muted small">Showing the first {MAX_SERIES} devices. Filter by device to see others.</p>
      )}
    </section>
  );
}
