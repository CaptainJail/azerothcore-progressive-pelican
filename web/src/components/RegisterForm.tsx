import { useState, type FormEvent } from "react";
import { login, register, type Session } from "../api";
import { storeSession } from "../session";

interface RegisterFormProps {
  onSession: (session: Session) => void;
}

function validate(username: string, password: string, repeat: string): string | null {
  if (!/^[A-Za-z0-9]{4,16}$/.test(username)) return "El usuario debe tener entre 4 y 16 caracteres, solo letras y números.";
  if (!/^[\x21-\x7E]{6,16}$/.test(password)) return "La contraseña debe tener entre 6 y 16 caracteres visibles, sin espacios.";
  if (password !== repeat) return "Las contraseñas no coinciden.";
  return null;
}

export function RegisterForm({ onSession }: RegisterFormProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [email, setEmail] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const localError = validate(username.trim(), password, repeat);
    if (localError) {
      setError(localError);
      return;
    }
    // Honeypot: los bots suelen rellenar cualquier campo visible que no se ve en pantalla.
    if (honeypot) return;
    setBusy(true);
    try {
      await register(username.trim(), password, email.trim() || undefined);
      const session = await login(username.trim(), password);
      storeSession(session);
      onSession(session);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "No se pudo crear la cuenta.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} noValidate>
      <h1>Crea tu cuenta</h1>
      <p className="page-lede">Gratis y sin tarjeta. Usuario de 4 a 16 letras o números y contraseña de 6 a 16 caracteres.</p>
      <label htmlFor="reg-username">Usuario</label>
      <input id="reg-username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" maxLength={16} required />
      <label htmlFor="reg-password">Contraseña</label>
      <input id="reg-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" maxLength={16} required />
      <label htmlFor="reg-repeat">Repite la contraseña</label>
      <input id="reg-repeat" type="password" value={repeat} onChange={(event) => setRepeat(event.target.value)} autoComplete="new-password" maxLength={16} required />
      <label htmlFor="reg-email">Email (opcional)</label>
      <input id="reg-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" maxLength={254} />
      <div className="hp-field" aria-hidden="true">
        <label htmlFor="reg-website">Página web</label>
        <input id="reg-website" value={honeypot} onChange={(event) => setHoneypot(event.target.value)} tabIndex={-1} autoComplete="off" />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Creando cuenta." : "Crear cuenta y entrar"}</button>
      <p className="form-hint">Al registrarte aceptas que no se permite el RMT: vender o comprar moneda, oro, personajes o cuentas por dinero real.</p>
    </form>
  );
}
