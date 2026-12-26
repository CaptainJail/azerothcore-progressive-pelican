import { useEffect, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import type { AuthMode, AuthSession, Health, RealmStatus } from "../../types";
import { APP_VERSION, GAME_LABEL } from "../../constants";
import { BrandIntro } from "../brand/BrandIntro";
import { BrandLogo } from "../BrandLogo";
import { BackgroundVideo } from "../BackgroundVideo";
import { AuthTabs } from "./AuthTabs";
import { LoginForm } from "./LoginForm";
import { RegisterForm } from "./RegisterForm";
import { ResetPasswordForm } from "./ResetPasswordForm";

interface AuthScreenProps {
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  notice: string | null;
  prefillUsername: string;
  initialMode?: AuthMode;
  onLogin: (username: string, password: string, remember?: boolean) => Promise<void>;
  onRegister: (username: string, password: string, email: string) => Promise<string>;
  onClearNotice: () => void;
  onCheckApi: () => Promise<void> | void;
}

/** Pantalla completa de acceso/registro; compone marca, pestañas y formularios. */
export function AuthScreen({ apiUrl, health, healthError, realm, notice, prefillUsername, initialMode = "login", onLogin, onRegister, onClearNotice, onCheckApi }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [loginPrefill, setLoginPrefill] = useState(prefillUsername);

  useEffect(() => {
    if (prefillUsername) setLoginPrefill(prefillUsername);
  }, [prefillUsername]);

  function switchMode(next: AuthMode) {
    setMode(next);
    setLocalNotice(null);
    onClearNotice();
  }

  async function handleRegister(username: string, password: string, email: string): Promise<string> {
    const account = await onRegister(username, password, email);
    setLocalNotice(`La cuenta ${account} se creó en el servidor. Ya puedes iniciar sesión.`);
    setLoginPrefill(account);
    setMode("login");
    return account;
  }

  function handleRecovered(username: string) {
    setLocalNotice(`La contraseña de ${username} se restableció. Inicia sesión con la nueva.`);
    setLoginPrefill(username);
    setMode("login");
  }

  const visibleNotice = localNotice || notice;
  const apiWarning = healthError || (!health ? "Comprobando la conexión con la API del launcher." : null);

  return (
    <main className="auth-shell">
      <BackgroundVideo className="auth-video" />
      <BrandIntro apiUrl={apiUrl} health={health} healthError={healthError} realm={realm} onCheckApi={onCheckApi} />
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-panel-inner auth-card">
          <div className="auth-card-heading">
            <div className="seal-mini" aria-hidden="true"><BrandLogo className="seal-crest" /></div>
            <div>
              <h2 id="auth-title">{mode === "register" ? "Forja tu cuenta" : mode === "reset" ? "Recupera tu cuenta" : "Accede al reino"}</h2>
              <p className="auth-subtitle">
                {mode === "register" ? "Tu cuenta del servidor, lista en menos de un minuto." : mode === "reset" ? "Restablece la contraseña con un código temporal." : "Usa las mismas credenciales que en el juego."}
              </p>
            </div>
          </div>

          {mode !== "reset" && <AuthTabs mode={mode} onChange={switchMode} />}

          {visibleNotice && (
            <div className="form-notice" role="status">
              <Check size={17} aria-hidden="true" /> <span>{visibleNotice}</span>
            </div>
          )}
          {!health && apiWarning && (
            <div className="form-error form-error-soft" role="status">
              <AlertTriangle size={17} aria-hidden="true" /> <span>{apiWarning}</span>
            </div>
          )}

          <div id="auth-panel" role={mode === "reset" ? undefined : "tabpanel"} aria-labelledby={mode === "reset" ? "auth-title" : mode === "register" ? "auth-tab-register" : "auth-tab-login"}>
            <div hidden={mode !== "login"}>
              <LoginForm initialUsername={loginPrefill} onLogin={onLogin} onForgotPassword={(username) => { if (username) setLoginPrefill(username); switchMode("reset"); }} />
            </div>
            <div hidden={mode !== "register"}>
              <RegisterForm onRegister={handleRegister} />
            </div>
            {mode === "reset" && (
              <ResetPasswordForm key="reset" apiUrl={apiUrl} initialUsername={loginPrefill} onRecovered={handleRecovered} />
            )}
          </div>

          <div className="auth-switch">
            {mode === "reset" ? (
              <button type="button" onClick={() => switchMode("login")}>¿Ya recordaste tu contraseña? <span>Inicia sesión</span></button>
            ) : mode === "login" ? (
              <button type="button" onClick={() => switchMode("register")}>¿Aún no tienes cuenta? <span>Forja una ahora</span></button>
            ) : (
              <button type="button" onClick={() => switchMode("login")}>¿Ya tienes cuenta? <span>Inicia sesión</span></button>
            )}
          </div>
        </div>
        <p className="auth-footnote">{GAME_LABEL} · Launcher v{APP_VERSION}</p>
      </section>
    </main>
  );
}
