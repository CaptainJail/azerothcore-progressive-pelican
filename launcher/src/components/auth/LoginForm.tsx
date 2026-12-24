import { useState, type FormEvent } from "react";
import { AlertTriangle, Eye, EyeOff, LockKeyhole, LogIn, Users } from "lucide-react";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";
import { errorMessage } from "../../utils/format";

interface LoginFormProps {
  initialUsername?: string;
  onLogin: (username: string, password: string, remember: boolean) => Promise<void>;
  onForgotPassword?: () => void;
}

/** Formulario de inicio de sesión con las credenciales del servidor. */
export function LoginForm({ initialUsername = "", onLogin, onForgotPassword }: LoginFormProps) {
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const cleanUsername = username.trim();
    if (!cleanUsername || !password) {
      setFormError("Escribe tu usuario y tu contraseña.");
      return;
    }
    setSubmitting(true);
    try {
      await onLogin(cleanUsername, password, remember);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      <FormField
        label="Usuario"
        hint="El mismo del juego"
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
        label="Contraseña"
        hint="No se guarda en el launcher"
        name="password"
        type={showPassword ? "text" : "password"}
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="••••••••"
        maxLength={16}
        required
        disabled={submitting}
        icon={<LockKeyhole size={17} aria-hidden="true" />}
        trailing={
          <button
            type="button"
            className="icon-button"
            onClick={() => setShowPassword((value) => !value)}
            aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
            title={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
          >
            {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
          </button>
        }
      />
      <label className="remember-row">
        <input
          type="checkbox"
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
          disabled={submitting}
        />
        <span>
          Recordar contraseña en este PC
          <small>Se guarda cifrada en el Administrador de credenciales de Windows.</small>
        </span>
      </label>
      {formError && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /> <span>{formError}</span>
        </div>
      )}
      <Button type="submit" variant="primary" block loading={submitting} icon={<LogIn size={18} aria-hidden="true" />}>
        {submitting ? "Conectando con el reino." : "Entrar al reino"}
      </Button>
      {onForgotPassword && (
        <button type="button" className="auth-forgot" onClick={onForgotPassword}>¿Olvidaste tu contraseña?</button>
      )}
      <p className="form-hint">Tu cuenta y tus personajes se consultan en el servidor. La contraseña nunca se guarda en el launcher.</p>
    </form>
  );
}
