import { useState, type FormEvent } from "react";
import { login, type Session } from "../api";
import { storeSession } from "../session";
import { DISCORD_CONTACT } from "../constants";

interface LoginFormProps {
  onSession: (session: Session) => void;
  initialUsername?: string;
  notice?: string | null;
}

export function LoginForm({ onSession, initialUsername = "", notice = null }: LoginFormProps) {
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!username.trim() || !password) {
      setError("Escribe tu usuario y tu contraseña.");
      return;
    }
    setBusy(true);
    try {
      const session = await login(username.trim(), password);
      if (remember && !storeSession(session)) {
        // La sesión queda en memoria aunque el almacenamiento esté bloqueado o lleno.
        setError("Sesión iniciada, pero no se pudo guardar en este equipo: tendrás que entrar de nuevo al recargar.");
      }
      onSession(session);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "No se pudo iniciar sesión.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} noValidate>
      <h1>Entrar en tu cuenta</h1>
      <p className="page-lede">La misma cuenta sirve para la web, el launcher y el juego.</p>
      {notice && <p className="form-notice" role="status">{notice}</p>}
      <label htmlFor="login-username">Usuario</label>
      <input id="login-username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" maxLength={16} required />
      <label htmlFor="login-password">Contraseña</label>
      <input id="login-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" maxLength={16} required />
      <label className="remember-row" htmlFor="login-remember">
        <input id="login-remember" type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
        <span>Recordar sesión en este equipo</span>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Entrando." : "Iniciar sesión"}</button>
      <p className="form-hint">Si no marcas Recordar, la sesión solo vive en esta pestaña y se cierra al recargar. {DISCORD_CONTACT}</p>
    </form>
  );
}
