import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Eye, EyeOff, LockKeyhole, ScrollText, ShieldCheck, UserPlus, Users } from "lucide-react";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";
import { REALM_LABEL } from "../../constants";
import { errorMessage } from "../../utils/format";

interface RegisterFormProps {
  onRegister: (username: string, password: string, email: string) => Promise<string>;
}

type RegisterField = "username" | "email" | "password" | "confirm";
type RegisterErrors = Partial<Record<RegisterField, string>>;

/** Puntuación orientativa de la contraseña: longitud, mayúsculas/minúsculas y dígitos o símbolos. */
function passwordStrength(value: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!value) return { score: 0, label: "" };
  let score = 0;
  if (value.length >= 6) score += 1;
  if (value.length >= 10) score += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/\d/.test(value) || /[^A-Za-z0-9]/.test(value)) score += 1;
  const clamped = Math.min(score, 4) as 0 | 1 | 2 | 3 | 4;
  const labels = ["", "Débil", "Aceptable", "Buena", "Fuerte"] as const;
  return { score: clamped, label: labels[clamped] };
}

/** Formulario de registro: crea la cuenta en el servidor mediante la API. */
export function RegisterForm({ onRegister }: RegisterFormProps) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [errors, setErrors] = useState<RegisterErrors>({});
  const [announced, setAnnounced] = useState("");
  const usernameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  const meter = passwordStrength(password);

  useEffect(() => {
    const timer = window.setTimeout(() => setAnnounced(meter.score > 0 ? meter.label : ""), 650);
    return () => window.clearTimeout(timer);
  }, [meter.label, meter.score]);

  function clearError(field: RegisterField) {
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const cleanUsername = username.trim();
    const cleanEmail = email.trim();
    const nextErrors: RegisterErrors = {};
    if (!/^[A-Za-z0-9]{4,16}$/.test(cleanUsername)) {
      nextErrors.username = "Entre 4 y 16 caracteres, solo letras y números.";
    }
    if (cleanEmail && (cleanEmail.length > 254 || !/^[\x21-\x7E]+$/.test(cleanEmail) || !cleanEmail.includes("@"))) {
      nextErrors.email = "Escribe un correo válido sin espacios o déjalo vacío.";
    }
    if (!/^[\x21-\x7E]{6,16}$/.test(password)) {
      nextErrors.password = "Entre 6 y 16 caracteres ASCII visibles, sin espacios.";
    }
    if (!confirm) {
      nextErrors.confirm = "Repite la contraseña.";
    } else if (password !== confirm) {
      nextErrors.confirm = "Las contraseñas no coinciden.";
    }
    setErrors(nextErrors);
    const firstInvalid = (["username", "email", "password", "confirm"] as const).find((field) => nextErrors[field]);
    if (firstInvalid) {
      ({ username: usernameRef, email: emailRef, password: passwordRef, confirm: confirmRef })[firstInvalid].current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      await onRegister(cleanUsername, password, cleanEmail);
      setUsername("");
      setEmail("");
      setPassword("");
      setConfirm("");
      setErrors({});
      setAnnounced("");
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  function toggleVisibility() {
    setShowPassword((value) => !value);
  }

  const visibilityButton = (
    <button
      type="button"
      className="icon-button"
      onClick={toggleVisibility}
      disabled={submitting}
      aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
      aria-pressed={showPassword}
      title={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
    >
      {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
    </button>
  );

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      <FormField
        label="Usuario"
        hint="4-16 · letras y números"
        name="username"
        autoComplete="username"
        value={username}
        onChange={(event) => { setUsername(event.target.value); clearError("username"); }}
        placeholder="p. ej. forjador"
        maxLength={16}
        autoFocus
        required
        disabled={submitting}
        error={errors.username}
        inputRef={usernameRef}
        icon={<Users size={17} aria-hidden="true" />}
      />
      <FormField
        label="Correo electrónico"
        hint="opcional"
        name="email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(event) => { setEmail(event.target.value); clearError("email"); }}
        placeholder="tu@correo.com"
        maxLength={254}
        disabled={submitting}
        error={errors.email}
        inputRef={emailRef}
        icon={<ScrollText size={17} aria-hidden="true" />}
      />
      <FormField
        label="Contraseña"
        hint="6-16 · ASCII visible, sin espacios"
        name="password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={password}
        onChange={(event) => { setPassword(event.target.value); clearError("password"); clearError("confirm"); }}
        placeholder="••••••••"
        maxLength={16}
        required
        disabled={submitting}
        error={errors.password}
        inputRef={passwordRef}
        icon={<LockKeyhole size={17} aria-hidden="true" />}
        trailing={visibilityButton}
      />
      <div className={`password-meter meter-${meter.score}`} aria-hidden="true">
        <div className="password-meter-bars">
          {[1, 2, 3, 4].map((step) => (
            <span key={step} className={`password-meter-bar${step <= meter.score ? " filled" : ""}`} />
          ))}
        </div>
        <span className="password-meter-label">{meter.score > 0 ? `Seguridad: ${meter.label}` : "Seguridad de la contraseña"}</span>
      </div>
      <span className="sr-only" aria-live="polite">{announced ? `Seguridad de la contraseña: ${announced}` : ""}</span>
      <FormField
        label="Repite la contraseña"
        name="confirm-password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={confirm}
        onChange={(event) => { setConfirm(event.target.value); clearError("confirm"); }}
        placeholder="••••••••"
        maxLength={16}
        required
        disabled={submitting}
        error={errors.confirm}
        inputRef={confirmRef}
        icon={<ShieldCheck size={17} aria-hidden="true" />}
      />
      {formError && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /> <span>{formError}</span>
        </div>
      )}
      <Button type="submit" variant="primary" block loading={submitting} icon={<UserPlus size={18} aria-hidden="true" />}>
        {submitting ? "Creando tu cuenta en el reino." : "Crear cuenta del servidor"}
      </Button>
      <p className="form-hint">
        La cuenta se crea directamente en <strong>{REALM_LABEL}</strong> con expansión <strong>Wrath of the Lich King</strong>. El correo es opcional.
      </p>
    </form>
  );
}
