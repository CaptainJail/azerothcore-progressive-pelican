import { useState, type FormEvent } from "react";
import { AlertTriangle, Check, KeyRound } from "lucide-react";
import { changePassword } from "../../api";
import { errorMessage } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";
import { ConfirmDialog } from "../ui/ConfirmDialog";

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
  const [confirmOpen, setConfirmOpen] = useState(false);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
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
    setMessage(null);
    setError(null);
    setConfirmOpen(true);
  }

  async function confirmPasswordChange() {
    if (busy) return;
    setBusy(true);
    try {
      await changePassword(apiUrl, token, currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage("Contraseña actualizada. Se cerraron las demás sesiones de tu cuenta.");
      setConfirmOpen(false);
    } catch (changeError) {
      setError(errorMessage(changeError));
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="account-vault account-password-card">
      <div className="account-section-head">
        <div className="account-section-title">
          <span className="account-section-icon" aria-hidden="true"><KeyRound size={20} /></span>
          <div>
            <h3>Cambiar contraseña</h3>
            <p>Se usa en el launcher y al entrar al juego. Al cambiarla se cierran las demás sesiones de la cuenta.</p>
          </div>
        </div>
      </div>
      <form className="settings-form" onSubmit={handleSubmit} noValidate>
        <div className="account-password-grid">
          <div className="account-password-wide">
            <FormField label="Contraseña actual" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} disabled={busy} />
          </div>
          <FormField label="Nueva contraseña" hint="8 a 16 caracteres" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} disabled={busy} />
          <FormField label="Repetir nueva contraseña" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} disabled={busy} />
        </div>
        {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
        {message && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{message}</span></div>}
        <div className="panel-actions">
          <Button type="submit" variant="primary" loading={busy} icon={<KeyRound size={16} aria-hidden="true" />}>Actualizar contraseña</Button>
          <p className="form-hint">La contraseña actual no se muestra por seguridad.</p>
        </div>
      </form>
      <ConfirmDialog
        open={confirmOpen}
        title="¿Cambiar tu contraseña?"
        eyebrow="Seguridad de la cuenta"
        icon={<KeyRound size={23} aria-hidden="true" />}
        tone="danger"
        confirmLabel="Sí, cambiar contraseña"
        cancelLabel="Volver"
        busy={busy}
        onCancel={() => { if (!busy) setConfirmOpen(false); }}
        onConfirm={() => void confirmPasswordChange()}
      >
        <p>Se actualizará la contraseña de tu cuenta del launcher y del juego.</p>
        <div className="confirm-summary">
          <div className="confirm-summary-line"><span>Sesión actual</span><strong>Se mantiene abierta</strong></div>
          <div className="confirm-summary-line"><span>Otras sesiones de la cuenta</span><strong>Se cerrarán</strong></div>
        </div>
        <p className="confirm-note">Comprueba que la nueva contraseña es la que quieres antes de continuar. La contraseña actual no se muestra por seguridad.</p>
      </ConfirmDialog>
    </Panel>
  );
}
