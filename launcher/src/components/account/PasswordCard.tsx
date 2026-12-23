import { useState, type FormEvent } from "react";
import { AlertTriangle, Check, KeyRound } from "lucide-react";
import { changePassword } from "../../api";
import { errorMessage } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";

interface PasswordCardProps {
  apiUrl: string;
  token: string;
}

/** Cambio de contraseña de la cuenta del launcher y del juego. */
export function PasswordCard({ apiUrl, token }: PasswordCardProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    if (!currentPassword || !newPassword) {
      setError("Escribe tu contraseña actual y la nueva.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("La nueva contraseña y su confirmación no coinciden.");
      return;
    }
    setBusy(true);
    try {
      await changePassword(apiUrl, token, currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage("Contraseña actualizada. Se cerraron las demás sesiones de tu cuenta.");
    } catch (changeError) {
      setError(errorMessage(changeError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="account-password-card">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Seguridad</p>
          <h3>Cambiar contraseña</h3>
        </div>
        <span className="panel-icon"><KeyRound size={19} aria-hidden="true" /></span>
      </div>
      <form className="settings-form" onSubmit={handleSubmit} noValidate>
        <FormField label="Contraseña actual" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} disabled={busy} />
        <FormField label="Nueva contraseña" hint="8 a 16 caracteres" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} disabled={busy} />
        <FormField label="Repetir nueva contraseña" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} disabled={busy} />
        {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
        {message && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{message}</span></div>}
        <div className="panel-actions">
          <Button type="submit" variant="primary" loading={busy} icon={<KeyRound size={16} aria-hidden="true" />}>Actualizar contraseña</Button>
        </div>
      </form>
      <p className="form-hint">La nueva contraseña se usa tanto en el launcher como al entrar al juego.</p>
    </Panel>
  );
}
