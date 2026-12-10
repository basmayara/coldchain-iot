import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../features/auth/AuthContext";
import type { Role } from "../types";
import Spinner from "./Spinner";

export default function ProtectedRoute({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { user, initializing } = useAuth();
  const location = useLocation();
  if (initializing) return <Spinner label="Loading session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="card">
        <h2>Access denied</h2>
        <p className="muted">Your role ({user.role}) cannot open this page.</p>
      </div>
    );
  }
  return <>{children}</>;
}
