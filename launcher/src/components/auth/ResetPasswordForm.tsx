import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Eye, EyeOff, KeyRound, ShieldCheck, Users } from "lucide-react";
import { resetPassword } from "../../api";
import { errorMessage } from "../../utils/format";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";

interface ResetPasswordFormProps {
  apiUrl: string;
  initialUsername?: string;
  onRecovered: (username: string) => void;
}

type ResetField = "username" | "code" | "password" | "confirm";
type ResetErrors = Partial<Record<ResetField, string>>;

/** Recuperación con un código temporal generado por administración. */
export function ResetPasswordForm({ apiUrl, initialUsername = "", onRecovered }: ResetPasswordFormProps) {
  const [username, setUsername] = useState(initialUsername);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [errors, setErrors] = useState<ResetErrors>({});
  const usernameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialUsername) setUsername(initialUsername);
  }, [initialUsername]);

  function clearError(field: ResetField) {
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const cleanUsername = username.trim();
    const cleanCode = code.trim().toUpperCase();
    const nextErrors: ResetErrors = {};
    if (!cleanUsername) nextErrors.username = "Escribe tu usuario.";
    if (!/^[A-Z0-9]{8}$/.test(cleanCode)) nextErrors.code = "El código temporal tiene 8 letras o números.";
    if (!/^[\x21-\x7E]{6,16}$/.test(newPassword)) nextErrors.password = "Entre 6 y 16 caracteres ASCII visibles, sin espacios.";
    if (!confirmPassword) nextErrors.confirm = "Repite la nueva contraseña.";
    else if (newPassword !== confirmPassword) nextErrors.confirm = "La nueva contraseña y su confirmación no coinciden.";
    setErrors(nextErrors);
    const firstInvalid = (["username", "code", "password", "confirm"] as const).find((field) => nextErrors[field]);
    if (firstInvalid) {
      ({ username: usernameRef, code: codeRef, password: passwordRef, confirm: confirmRef })[firstInvalid].current?.focus();
      return;
    }
    setConfirmError(null);
    setConfirmOpen(true);
  }

  async function confirmReset() {
    if (busy) return;
    const cleanUsername = username.trim();
    const cleanCode = code.trim().toUpperCase();
    setBusy(true);
    setConfirmError(null);
    try {
      await resetPassword(apiUrl, cleanUsername, cleanCode, newPassword);
      setCode("");
      setNewPassword("");
      setConfirmPassword("");
      setConfirmOpen(false);
      onRecovered(cleanUsername);
    } catch (resetError) {
      setConfirmError(errorMessage(resetError));
    } finally {
      setBusy(false);
    }
  }

  const visibilityButton = (
    <button
      type="button"
      className="icon-button"
      onClick={() => setShowPassword((value) => !value)}
      disabled={busy}
      aria-label={showPassword ? "Ocultar contraseñas" : "Mostrar contraseñas"}
      aria-pressed={showPassword}
      title={showPassword ? "Ocultar contraseñas" : "Mostrar contraseñas"}
    >
      {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
    </button>
  );

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      <p className="form-hint">Pide a administración un código temporal. Caduca en 15 minutos y solo se puede usar una vez.</p>
      <FormField
        label="Usuario"
        name="username"
        autoComplete="username"
        value={username}
        onChange={(event) => { setUsername(event.target.value); clearError("username"); }}
        maxLength={16}
        autoFocus={!initialUsername}
        required
        disabled={busy}
        error={errors.username}
        inputRef={usernameRef}
        icon={<Users size={17} aria-hidden="true" />}
      />
      <FormField
        label="Código temporal"
        hint="8 letras o números"
        name="code"
        autoComplete="one-time-code"
        value={code}
        onChange={(event) => { setCode(event.target.value.toUpperCase()); clearError("code"); }}
        autoFocus={Boolean(initialUsername)}
        maxLength={8}
        required
        disabled={busy}
        error={errors.code}
        inputRef={codeRef}
        icon={<ShieldCheck size={17} aria-hidden="true" />}
      />
      <FormField
        label="Nueva contraseña"
        hint="6-16 · ASCII visible, sin espacios"
        name="new-password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={newPassword}
        onChange={(event) => { setNewPassword(event.target.value); clearError("password"); clearError("confirm"); }}
        maxLength={16}
        required
        disabled={busy}
        error={errors.password}
        inputRef={passwordRef}
        icon={<KeyRound size={17} aria-hidden="true" />}
        trailing={visibilityButton}
      />
      <FormField
        label="Repetir nueva contraseña"
        name="confirm-password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={confirmPassword}
        onChange={(event) => { setConfirmPassword(event.target.value); clearError("confirm"); }}
        maxLength={16}
        required
        disabled={busy}
        error={errors.confirm}
        inputRef={confirmRef}
        icon={<KeyRound size={17} aria-hidden="true" />}
      />
      {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
      <Button type="submit" variant="primary" block loading={busy} icon={<KeyRound size={18} aria-hidden="true" />}>Restablecer contraseña</Button>
      <p className="form-hint">Al restablecerla se cierran todas las sesiones abiertas de la cuenta.</p>
      <ConfirmDialog
        open={confirmOpen}
        title="¿Restablecer tu contraseña?"
        eyebrow="Recuperación de cuenta"
        icon={<KeyRound size={23} aria-hidden="true" />}
        tone="danger"
        confirmLabel="Restablecer contraseña"
        cancelLabel="Volver"
        busy={busy}
        error={confirmError}
        onCancel={() => { if (!busy) setConfirmOpen(false); }}
        onConfirm={() => void confirmReset()}
      >
        <p>Se cambiará la contraseña de <strong>{username.trim() || "tu cuenta"}</strong> usando el código temporal.</p>
        <div className="confirm-summary">
          <div className="confirm-summary-line"><span>Código temporal</span><strong>Se consumirá al confirmar</strong></div>
          <div className="confirm-summary-line"><span>Sesiones abiertas</span><strong>Se cerrarán por seguridad</strong></div>
        </div>
        <p className="confirm-note">El código caduca en 15 minutos y solo puede usarse una vez. Asegúrate de haber escrito bien la nueva contraseña antes de continuar.</p>
      </ConfirmDialog>
    </form>
  );
}
