import { useRef, type KeyboardEvent } from "react";
import { LogIn, UserPlus } from "lucide-react";
import type { AuthMode } from "../../types";

interface AuthTabsProps {
  mode: AuthMode;
  onChange: (mode: AuthMode) => void;
}

/** Selector de pestaña entre iniciar sesión y crear cuenta. */
export function AuthTabs({ mode, onChange }: AuthTabsProps) {
  const loginRef = useRef<HTMLButtonElement>(null);
  const registerRef = useRef<HTMLButtonElement>(null);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "ArrowLeft" || event.key === "Home" ? "login" : "register";
    onChange(next);
    (next === "login" ? loginRef : registerRef).current?.focus();
  }

  return (
    <div className="auth-tabs" role="tablist" aria-label="Acceso o registro">
      <button
        ref={loginRef}
        id="auth-tab-login"
        type="button"
        role="tab"
        aria-selected={mode === "login"}
        aria-controls="auth-panel"
        tabIndex={mode === "login" ? 0 : -1}
        className={mode === "login" ? "active" : ""}
        onClick={() => onChange("login")}
        onKeyDown={onKeyDown}
      >
        <LogIn size={16} aria-hidden="true" /> Iniciar sesión
      </button>
      <button
        ref={registerRef}
        id="auth-tab-register"
        type="button"
        role="tab"
        aria-selected={mode === "register"}
        aria-controls="auth-panel"
        tabIndex={mode === "register" ? 0 : -1}
        className={mode === "register" ? "active" : ""}
        onClick={() => onChange("register")}
        onKeyDown={onKeyDown}
      >
        <UserPlus size={16} aria-hidden="true" /> Crear cuenta
      </button>
    </div>
  );
}
