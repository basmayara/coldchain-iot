import { useState, type FormEvent } from "react";
import { fmtDate } from "../../lib/format";
import { sendMessage } from "../../services/incidents";
import type { IncidentMessage } from "../../types";
import { useAuth } from "../auth/AuthContext";

interface Props {
  incidentId: number;
  messages: IncidentMessage[];
  onSent: () => Promise<void>;
}

export default function Discussion({ incidentId, messages, onSent }: Props) {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await sendMessage(incidentId, text.trim());
      setText("");
      await onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-label="Discussion">
      <h2>Discussion</h2>
      {messages.length === 0 && <p className="muted">No messages yet. Write what you see or what you did.</p>}
      <ul className="chat">
        {messages.map((m) => (
          <li key={m.id} className={m.author?.id === user?.id ? "mine" : ""}>
            <span className="who">{m.author?.username ?? "Former user"} · {fmtDate(m.created_at)}</span>
            {m.body}
          </li>
        ))}
      </ul>
      <form className="chat-form" onSubmit={submit}>
        <textarea
          aria-label="Message"
          placeholder="Write a message…"
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>Send</button>
      </form>
      {error && <p role="alert" className="text-error small">{error}</p>}
    </section>
  );
}
