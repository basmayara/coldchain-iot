import { useEffect, useState, type FormEvent } from "react";
import ErrorBox from "../../components/ErrorBox";
import { useAsync } from "../../hooks/useAsync";
import { asArray } from "../../lib/array";
import { fmtDate } from "../../lib/format";
import {
  changePassword, getAlertDelays, getTelegram, listAudit, saveAlertDelays, testTelegram, type AlertDelays, type AuditEntry,
} from "../../services/settings";
import { useAuth } from "../auth/AuthContext";
import PageHeader from "../shared/PageHeader";

type Result = { ok: boolean; text: string } | null;

function Message({ result }: { result: Result }) {
  if (!result) return null;
  return <div role={result.ok ? "status" : "alert"} className={`alert ${result.ok ? "alert-ok" : "alert-error"}`}>{result.text}</div>;
}

function useAction() {
  const [result, setResult] = useState<Result>(null);
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setResult(null);
    try {
      await action();
      setResult({ ok: true, text: done });
      return true;
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : String(err) });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { result, busy, run };
}

function DelaysCard() {
  const { data, error } = useAsync(getAlertDelays, []);
  const [form, setForm] = useState<AlertDelays | null>(null);
  const { result, busy, run } = useAction();
  useEffect(() => { if (data) setForm(data); }, [data]);
  const field = (key: keyof AlertDelays, label: string) => form && (
    <label>
      {label}
      <input type="number" min={1} value={form[key]} onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} required />
    </label>
  );
  return (
    <section className="card">
      <h2>When nobody has seen an alert</h2>
      <ErrorBox message={error} />
      <form
        className="form-grid"
        onSubmit={(e) => { e.preventDefault(); if (form) void run(() => saveAlertDelays(form), "Delays saved."); }}
      >
        {field("reminder_minutes", "Remind the worker after (minutes)")}
        {field("supervisor_minutes", "Alert the supervisor after (minutes)")}
        {field("admin_minutes", "Alert the admin after (minutes)")}
        <div className="full form-actions"><button type="submit" className="btn btn-primary" disabled={busy || !form}>Save</button></div>
      </form>
      <Message result={result} />
    </section>
  );
}

function TelegramCard() {
  const { data, error } = useAsync(getTelegram, []);
  const { result, busy, run } = useAction();
  return (
    <section className="card">
      <h2>Telegram alerts</h2>
      <ErrorBox message={error} />
      {data && !data.configured && (
        <p className="muted">
          Not set up yet. Create a bot with @BotFather in Telegram, paste its token in the <code>.env</code> file, send the bot a
          message, then run <code>python manage.py telegram_setup</code>.
        </p>
      )}
      {data?.configured && (
        <p>Set up. {data.last_attempt_at ? `Last alert: ${fmtDate(data.last_attempt_at)}.` : "No alert sent yet."}</p>
      )}
      <button type="button" className="btn" disabled={busy || !data?.configured} onClick={() => run(testTelegram, "Test message sent. Check Telegram.")}>
        Send a test message
      </button>
      <div style={{ marginTop: 12 }}><Message result={result} /></div>
    </section>
  );
}

function PasswordCard() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const { result, busy, run } = useAction();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await run(() => changePassword(current, next), "Password changed.")) {
      setCurrent("");
      setNext("");
    }
  }
  return (
    <section className="card">
      <h2>My password</h2>
      <form className="form-grid" onSubmit={submit}>
        <label>Current password<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></label>
        <label>New password<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required /></label>
        <div className="full form-actions"><button type="submit" className="btn btn-primary" disabled={busy}>Change password</button></div>
      </form>
      <Message result={result} />
    </section>
  );
}

function ActivityCard() {
  const { data, error } = useAsync(listAudit, []);
  const rows = asArray<AuditEntry>(data);
  return (
    <section className="card">
      <h2>Activity log</h2>
      <ErrorBox message={error} />
      {rows.length === 0 ? <p className="muted">No changes recorded yet.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>On</th></tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.id}><td>{fmtDate(r.at)}</td><td>{r.actor_name ?? "Former user"}</td><td>{r.action}</td><td>{r.target}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function SettingsPage() {
  const { hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  return (
    <>
      <PageHeader title="Settings" />
      {isAdmin && <TelegramCard />}
      {isAdmin && <DelaysCard />}
      <PasswordCard />
      {isAdmin && <ActivityCard />}
    </>
  );
}
