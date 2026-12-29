import { useEffect, useState } from "react";
import type { Session } from "../api";
import { clearSession, readSession } from "../session";
import { LoginForm } from "../components/LoginForm";
import { RegisterForm } from "../components/RegisterForm";
import { AccountPanel } from "../components/AccountPanel";

const EXPIRED_NOTICE = "Tu sesión ha caducado. Vuelve a iniciar sesión.";

export function Account() {
  const [session, setSession] = useState<Session | null>(() => readSession());
  const [mode, setMode] = useState<"login" | "register">("login");
  const [notice, setNotice] = useState<string | null>(null);
  const [initialUsername, setInitialUsername] = useState("");

  useEffect(() => {
    const onUnauthorized = () => {
      setSession(null);
      setNotice(EXPIRED_NOTICE);
    };
    window.addEventListener("forja-web:unauthorized", onUnauthorized);
    return () => window.removeEventListener("forja-web:unauthorized", onUnauthorized);
  }, []);

  // Cierra la sesión también al llegar a su caducidad, aunque no se haga ninguna llamada a la API.
  useEffect(() => {
    if (!session) return;
    const remaining = session.expiresAt * 1000 - Date.now();
    if (remaining <= 0) {
      clearSession();
      setSession(null);
      setNotice(EXPIRED_NOTICE);
      return;
    }
    const timer = window.setTimeout(() => {
      clearSession();
      setSession(null);
      setNotice(EXPIRED_NOTICE);
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [session]);

  if (session) {
    return <AccountPanel session={session} onLogout={() => { clearSession(); setSession(null); setNotice(null); }} />;
  }

  return (
    <section className="section narrow-page" aria-label="Cuenta del jugador">
      <div className="auth-switch" role="group" aria-label="Iniciar sesión o registrarse">
        <button type="button" className={mode === "login" ? "active" : ""} aria-pressed={mode === "login"} onClick={() => { setMode("login"); setNotice(null); }}>Iniciar sesión</button>
        <button type="button" className={mode === "register" ? "active" : ""} aria-pressed={mode === "register"} onClick={() => { setMode("register"); setNotice(null); }}>Crear cuenta</button>
      </div>
      {mode === "login" ? (
        <LoginForm onSession={setSession} initialUsername={initialUsername} notice={notice} />
      ) : (
        <RegisterForm
          onSession={setSession}
          onRegistered={(username) => {
            setInitialUsername(username);
            setMode("login");
            setNotice("Cuenta creada. Inicia sesión con tu usuario y contraseña.");
          }}
        />
      )}
    </section>
  );
}
