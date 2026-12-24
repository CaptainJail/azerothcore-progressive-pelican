import { useState, type FormEvent } from "react";
import { AlertTriangle, Eye, EyeOff, LockKeyhole, ScrollText, ShieldCheck, UserPlus, Users } from "lucide-react";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";
import { REALM_LABEL } from "../../constants";
import { errorMessage } from "../../utils/format";

interface RegisterFormProps {
  onRegister: (username: string, password: string, email: string) => Promise<string>;
}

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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const cleanUsername = username.trim();
    const cleanEmail = email.trim();
    if (!/^[A-Za-z0-9]{4,16}$/.test(cleanUsername)) {
      setFormError("El usuario debe tener entre 4 y 16 caracteres, solo letras y números.");
      return;
    }
    if (!/^[\x21-\x7E]{6,16}$/.test(password)) {
      setFormError("La contraseña debe tener entre 6 y 16 caracteres ASCII visibles, sin espacios.");
      return;
    }
    if (password !== confirm) {
      setFormError("Las contraseñas no coinciden.");
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError("El correo electrónico no tiene un formato válido.");
      return;
    }
    setSubmitting(true);
    try {
      await onRegister(cleanUsername, password, cleanEmail);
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
      aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
      title={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
    >
      {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
    </button>
  );

  const meter = passwordStrength(password);

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      <FormField
        label="Usuario"
        hint="4-16 · letras y números"
        name="username"
        autoComplete="username"
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        placeholder="p. ej. forjador"
        maxLength={16}
        autoFocus
        required
        disabled={submitting}
        icon={<Users size={17} aria-hidden="true" />}
      />
      <FormField
        label="Correo electrónico"
        hint="opcional"
        name="email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="tu@correo.com"
        maxLength={254}
        disabled={submitting}
        icon={<ScrollText size={17} aria-hidden="true" />}
      />
      <FormField
        label="Contraseña"
        hint="6-16 · sin espacios"
        name="password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="••••••••"
        maxLength={16}
        required
        disabled={submitting}
        icon={<LockKeyhole size={17} aria-hidden="true" />}
        trailing={visibilityButton}
      />
      {meter.score > 0 && (
        <div className={`password-meter meter-${meter.score}`}>
          <div className="password-meter-bars" aria-hidden="true">
            {[1, 2, 3, 4].map((step) => (
              <span key={step} className={`password-meter-bar${step <= meter.score ? " filled" : ""}`} />
            ))}
          </div>
          <span className="password-meter-label" role="status">Seguridad: {meter.label}</span>
        </div>
      )}
      <FormField
        label="Repite la contraseña"
        name="confirm-password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={confirm}
        onChange={(event) => setConfirm(event.target.value)}
        placeholder="••••••••"
        maxLength={16}
        required
        disabled={submitting}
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
