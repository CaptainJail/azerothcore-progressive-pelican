import { useState, type FormEvent } from "react";
import { AlertTriangle, Check, KeyRound, ShieldCheck, Users } from "lucide-react";
import { resetPassword } from "../../api";
import { errorMessage } from "../../utils/format";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";

interface ResetPasswordFormProps {
  apiUrl: string;
  initialUsername?: string;
  onRecovered: (username: string) => void;
}

/** Recuperación con un código temporal generado por administración. */
export function ResetPasswordForm({ apiUrl, initialUsername = "", onRecovered }: ResetPasswordFormProps) {
  const [username, setUsername] = useState(initialUsername);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDone(null);
    if (!username.trim() || !code.trim() || !newPassword) {
      setError("Escribe tu usuario, el código temporal y la nueva contraseña.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("La nueva contraseña y su confirmación no coinciden.");
      return;
    }
    setBusy(true);
    try {
      await resetPassword(apiUrl, username.trim(), code.trim(), newPassword);
      setDone("Contraseña restablecida. Ya puedes iniciar sesión con la nueva.");
      setCode("");
      setNewPassword("");
      setConfirmPassword("");
      onRecovered(username.trim());
    } catch (resetError) {
      setError(errorMessage(resetError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      <p className="form-hint">Pide a administración un código temporal. Caduca en 15 minutos y solo se puede usar una vez.</p>
      <FormField label="Usuario" name="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} maxLength={16} required disabled={busy} icon={<Users size={17} aria-hidden="true" />} />
      <FormField label="Código temporal" hint="8 caracteres" name="code" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={16} required disabled={busy} icon={<ShieldCheck size={17} aria-hidden="true" />} />
      <FormField label="Nueva contraseña" hint="8 a 16 caracteres" name="new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} maxLength={16} required disabled={busy} icon={<KeyRound size={17} aria-hidden="true" />} />
      <FormField label="Repetir nueva contraseña" name="confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} maxLength={16} required disabled={busy} icon={<KeyRound size={17} aria-hidden="true" />} />
      {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
      {done && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{done}</span></div>}
      <Button type="submit" variant="primary" block loading={busy} icon={<KeyRound size={18} aria-hidden="true" />}>Restablecer contraseña</Button>
      <p className="form-hint">Al restablecerla se cierran todas las sesiones abiertas de la cuenta.</p>
    </form>
  );
}
