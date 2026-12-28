import { useCallback, useEffect, useRef, useState } from "react";
import {
  API_STORAGE_KEY,
  DEFAULT_API_BASE_URL,
  GAME_PATH_STORAGE_KEY,
  chooseGameDirectory,
  clearStoredSession,
  getDefaultGamePath,
  launchGame,
  loadStoredSession,
  loginAccount,
  logoutAccount,
  normalizeBaseUrl,
  registerAccount,
  storeSession,
} from "./api";
import type { AuthSession } from "./types";
import { useServerStatus } from "./hooks/useServerStatus";
import { errorMessage } from "./utils/format";
import { purgeLegacyPortraits } from "./utils/portraitCache";
import { AuthScreen } from "./components/auth/AuthScreen";
import { AppShell } from "./components/layout/AppShell";
import { Toast } from "./components/ui/Toast";

/**
 * Raíz del launcher. Mantiene la sesión, la API configurada y la carpeta del juego;
 * cada pantalla y tarjeta vive en su propio componente dentro de `src/components/`.
 */
export default function App() {
  const [apiUrl, setApiUrl] = useState(() => normalizeBaseUrl(localStorage.getItem(API_STORAGE_KEY) || DEFAULT_API_BASE_URL));
  const [session, setSession] = useState<AuthSession | null>(null);
  const [booted, setBooted] = useState(false);
  const [gamePath, setGamePath] = useState(() => localStorage.getItem(GAME_PATH_STORAGE_KEY) || "");
  const [notice, setNotice] = useState<string | null>(null);
  const [prefillUsername, setPrefillUsername] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const sessionRef = useRef<AuthSession | null>(null);
  const { health, healthError, realm, refresh } = useServerStatus(apiUrl);

  useEffect(() => {
    purgeLegacyPortraits();
    let active = true;
    void loadStoredSession()
      .then((restored) => { if (active) { sessionRef.current = restored; setSession(restored); } })
      .catch(() => undefined)
      .finally(() => { if (active) setBooted(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    if (localStorage.getItem(GAME_PATH_STORAGE_KEY)) return;
    void getDefaultGamePath().then((detected) => {
      if (!detected) return;
      setGamePath(detected);
      localStorage.setItem(GAME_PATH_STORAGE_KEY, detected);
    }).catch(() => undefined);
  }, []);

  const handleLogout = useCallback((notifyServer = true) => {
    const current = sessionRef.current;
    if (current && notifyServer) void logoutAccount(apiUrl, current.token).catch(() => undefined);
    sessionRef.current = null;
    setSession(null);
    setNotice(null);
    void clearStoredSession();
  }, [apiUrl]);

  // Cualquier respuesta 401 de una petición autenticada cierra la sesión y detiene los sondeos.
  useEffect(() => {
    const onUnauthorized = () => { if (sessionRef.current) handleLogout(false); };
    window.addEventListener("forja:unauthorized", onUnauthorized);
    return () => window.removeEventListener("forja:unauthorized", onUnauthorized);
  }, [handleLogout]);

  // Caducidad local de la sesión: evita seguir consultando la API con un token vencido.
  useEffect(() => {
    if (!session) return;
    const check = () => { if (session.expiresAt * 1000 <= Date.now()) handleLogout(false); };
    check();
    const timer = window.setInterval(check, 30000);
    return () => window.clearInterval(timer);
  }, [session, handleLogout]);

  async function handleLogin(username: string, password: string) {
    const nextSession = await loginAccount(apiUrl, username, password);
    await storeSession(nextSession);
    sessionRef.current = nextSession;
    setSession(nextSession);
    setNotice(null);
  }

  async function handleRegister(username: string, password: string, email: string): Promise<string> {
    const account = await registerAccount(apiUrl, { username, password, email: email || undefined });
    setPrefillUsername(account.username);
    return account.username;
  }

  async function handleChooseFolder() {
    try {
      const selected = await chooseGameDirectory();
      if (selected) {
        setGamePath(selected);
        localStorage.setItem(GAME_PATH_STORAGE_KEY, selected);
      }
    } catch (error) {
      setToast(errorMessage(error));
    }
  }

  function handleSaveApi(value: string) {
    const normalized = normalizeBaseUrl(value);
    localStorage.setItem(API_STORAGE_KEY, normalized);
    setApiUrl(normalized);
    // La sesión pertenece al servidor anterior; no se reutiliza contra otra API.
    if (normalized !== apiUrl) {
      sessionRef.current = null;
      setSession(null);
      void clearStoredSession();
      setNotice("Dirección de API cambiada. Inicia sesión de nuevo para crear una sesión en el nuevo servidor.");
    }
  }

  async function handlePlay() {
    if (!session || !gamePath) {
      setToast("Elige primero la carpeta del juego.");
      return;
    }
    setLaunching(true);
    try {
      // El auto-login por teclado está desactivado: la contraseña se escribe en el cliente.
      const result = await launchGame(gamePath, session.account.username, null);
      if (!result.autoLogin) setToast(result.message);
    } catch (launchError) {
      setToast(errorMessage(launchError));
    } finally {
      setLaunching(false);
    }
  }

  if (!booted) {
    return <div className="app-boot" role="status">Cargando sesión…</div>;
  }

  return (
    <>
      {session ? (
        <AppShell
          session={session}
          apiUrl={apiUrl}
          health={health}
          healthError={healthError}
          realm={realm}
          gamePath={gamePath}
          launching={launching}
          onPlay={() => void handlePlay()}
          onChooseFolder={() => void handleChooseFolder()}
          onLogout={() => handleLogout(true)}
          onRefreshStatus={() => void refresh(apiUrl)}
          onSaveApi={handleSaveApi}
        />
      ) : (
        <AuthScreen
          apiUrl={apiUrl}
          health={health}
          healthError={healthError}
          realm={realm}
          notice={notice}
          prefillUsername={prefillUsername}
          onLogin={handleLogin}
          onRegister={handleRegister}
          onClearNotice={() => setNotice(null)}
          onCheckApi={() => refresh(apiUrl)}
        />
      )}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}
