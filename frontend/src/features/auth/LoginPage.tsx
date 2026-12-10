import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const from = (location.state as { from?: string } | null)?.from ?? "/";
  if (user) return <Navigate to={from} replace />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(username.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={onSubmit} aria-label="Sign in">
        <aside className="login-showcase">
          <div className="login-brand">
            <span className="login-logo" aria-hidden="true">❄</span>
            <span>Cold Chain Monitor</span>
          </div>
          <div className="login-showcase-copy">
            <span className="login-eyebrow">
              <span className="login-eyebrow-dot" />
              COLD CHAIN OPERATIONS
            </span>
            <h1>
              Protect every
              <br />
              <span>degree.</span>
            </h1>
            <p>One clear view of your devices, readings, and incidents—so every shipment stays in range.</p>
          </div>
          <div className="login-preview" aria-hidden="true">
            <div className="login-preview-head">
              <span>TEMPERATURE TREND</span>
              <span className="login-preview-live">MONITORING</span>
            </div>
            <div className="login-preview-reading">
              <strong>4.2°</strong>
              <span>within safe range</span>
            </div>
            <svg className="login-preview-chart" viewBox="0 0 320 45" preserveAspectRatio="none">
              <path d="M0 35 C25 30 34 36 58 24 S91 19 111 25 S145 13 166 20 S201 28 222 13 S259 20 279 11 S306 14 320 5" fill="none" stroke="#0a9b91" strokeWidth="3" strokeLinecap="round" />
              <path d="M0 35 C25 30 34 36 58 24 S91 19 111 25 S145 13 166 20 S201 28 222 13 S259 20 279 11 S306 14 320 5 L320 45 L0 45 Z" fill="url(#trendFill)" />
              <defs>
                <linearGradient id="trendFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#0a9b91" stopOpacity=".22" />
                  <stop offset="100%" stopColor="#0a9b91" stopOpacity="0" />
                </linearGradient>
              </defs>
            </svg>
          </div>
          <div className="login-showcase-foot">Temperature <span>·</span> Humidity <span>·</span> Alerts</div>
        </aside>

        <div className="login-form-panel">
          <div className="login-heading">
            <span className="login-kicker">SECURE OPERATIONS PORTAL</span>
            <h2>Welcome back</h2>
            <p>Sign in to your monitoring workspace.</p>
          </div>
          <div className="login-fields">
            <label className="login-label">
              Username
              <input
                className="login-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                placeholder="Enter your username"
                required
              />
            </label>
            <label className="login-label">
              Password
              <input
                className="login-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="Enter your password"
                required
              />
            </label>
          </div>
          {error && (
            <div role="alert" className="alert alert-error login-error">
              {error}
            </div>
          )}
          <button type="submit" className="btn btn-primary login-submit" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign in"}
          </button>
          <p className="login-security">
            <span className="login-security-mark" aria-hidden="true">✦</span>
            Secure access to your cold-chain operations
          </p>
        </div>
      </form>
    </div>
  );
}
