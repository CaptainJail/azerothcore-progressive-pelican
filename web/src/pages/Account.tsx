import { useEffect, useState } from "react";
import type { Session } from "../api";
import { clearSession, readSession } from "../session";
import { LoginForm } from "../components/LoginForm";
import { RegisterForm } from "../components/RegisterForm";
import { AccountPanel } from "../components/AccountPanel";

export function Account() {
  const [session, setSession] = useState<Session | null>(() => readSession());
  const [mode, setMode] = useState<"login" | "register">("login");

  useEffect(() => {
    const onUnauthorized = () => setSession(null);
    window.addEventListener("forja-web:unauthorized", onUnauthorized);
    return () => window.removeEventListener("forja-web:unauthorized", onUnauthorized);
  }, []);

  if (session) {
    return <AccountPanel session={session} onLogout={() => { clearSession(); setSession(null); }} />;
  }

  return (
    <section className="section narrow-page" aria-label="Cuenta del jugador">
      <div className="auth-switch" role="group" aria-label="Iniciar sesión o registrarse">
        <button type="button" className={mode === "login" ? "active" : ""} aria-pressed={mode === "login"} onClick={() => setMode("login")}>Iniciar sesión</button>
        <button type="button" className={mode === "register" ? "active" : ""} aria-pressed={mode === "register"} onClick={() => setMode("register")}>Crear cuenta</button>
      </div>
      {mode === "login" ? <LoginForm onSession={setSession} /> : <RegisterForm onSession={setSession} />}
    </section>
  );
}
