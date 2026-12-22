import { LogIn, UserPlus } from "lucide-react";
import type { AuthMode } from "../../types";

interface AuthTabsProps {
  mode: AuthMode;
  onChange: (mode: AuthMode) => void;
}

/** Selector de pestaña entre iniciar sesión y crear cuenta. */
export function AuthTabs({ mode, onChange }: AuthTabsProps) {
  return (
    <div className="auth-tabs" role="tablist" aria-label="Acceso o registro">
      <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => onChange("login")}>
        <LogIn size={16} aria-hidden="true" /> Iniciar sesión
      </button>
      <button type="button" role="tab" aria-selected={mode === "register"} className={mode === "register" ? "active" : ""} onClick={() => onChange("register")}>
        <UserPlus size={16} aria-hidden="true" /> Crear cuenta
      </button>
    </div>
  );
}
