import { useState, type FormEvent } from "react";
import { changePassword } from "../api";

interface ChangePasswordFormProps {
  token: string;
  onDone: () => void;
  onCancel: () => void;
}

export function ChangePasswordForm({ token, onDone, onCancel }: ChangePasswordFormProps) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!current || !next) {
      setError("Escribe tu contraseña actual y la nueva.");
      return;
    }
    if (!/^[\x21-\x7E]{6,16}$/.test(next)) {
      setError("La nueva contraseña debe tener entre 6 y 16 caracteres visibles, sin espacios.");
      return;
    }
    if (next !== repeat) {
      setError("Las contraseñas nuevas no coinciden.");
      return;
    }
    setBusy(true);
    try {
      await changePassword(token, current, next);
      onDone();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "No se pudo cambiar la contraseña.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} noValidate>
      <h2>Cambiar contraseña</h2>
      <label htmlFor="cp-current">Contraseña actual</label>
      <input id="cp-current" type="password" value={current} onChange={(event) => setCurrent(event.target.value)} autoComplete="current-password" maxLength={16} required />
      <label htmlFor="cp-next">Nueva contraseña</label>
      <input id="cp-next" type="password" value={next} onChange={(event) => setNext(event.target.value)} autoComplete="new-password" maxLength={16} required />
      <label htmlFor="cp-repeat">Repite la nueva contraseña</label>
      <input id="cp-repeat" type="password" value={repeat} onChange={(event) => setRepeat(event.target.value)} autoComplete="new-password" maxLength={16} required />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Guardando." : "Guardar contraseña"}</button>
        <button className="btn btn-quiet" type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </form>
  );
}
