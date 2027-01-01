import { useState } from "react";
import { Link } from "react-router-dom";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import { useAsync } from "../../hooks/useAsync";
import { useInterval } from "../../hooks/useInterval";
import { asArray } from "../../lib/array";
import { fmtDate } from "../../lib/format";
import { listNotifications, markAllRead, markRead } from "../../services/notifications";
import type { AppNotification } from "../../types";
import PageHeader from "../shared/PageHeader";

export default function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { data, error, loading, reload } = useAsync(() => listNotifications(unreadOnly), [unreadOnly]);
  useInterval(() => void reload(), 10);
  const rows = asArray<AppNotification>(data);
  const run = (action: Promise<unknown>) =>
    action.then(() => { setFailure(null); return reload(); }, (err: Error) => setFailure(err.message));

  return (
    <>
      <PageHeader
        title="Alerts"
        actions={
          <>
            <div className="segmented" role="group" aria-label="Filter">
              <button type="button" className={unreadOnly ? "" : "active"} aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>All</button>
              <button type="button" className={unreadOnly ? "active" : ""} aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>Unread</button>
            </div>
            <button type="button" className="btn" onClick={() => run(markAllRead())}>Mark all as read</button>
          </>
        }
      />
      <ErrorBox message={failure ?? error} onRetry={reload} />
      {loading && !data ? <Spinner /> : (
        <section className="card">
          {rows.length === 0 && <p className="muted">No alerts here.</p>}
          {rows.map((n) => (
            <div key={n.id} className={`notice ${n.read_at ? "" : "unread"}`}>
              <div>
                <strong>{n.title}</strong>
                {n.body && <p>{n.body}</p>}
                <p className="muted small">{fmtDate(n.created_at)}</p>
              </div>
              <div className="row">
                {n.incident && (
                  <Link className="btn btn-small" to={`/incidents/${n.incident}`} onClick={() => { if (!n.read_at) void markRead(n.id).catch(() => undefined); }}>
                    Open
                  </Link>
                )}
                {!n.read_at && <button type="button" className="btn btn-small" onClick={() => run(markRead(n.id))}>Mark as read</button>}
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
