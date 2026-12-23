import { useEffect, useRef, useState } from "react";
import {
  API_STORAGE_KEY,
  DEFAULT_API_BASE_URL,
  GAME_PATH_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  chooseGameDirectory,
  forgetGameCredentials,
  getDefaultGamePath,
  launchGame,
  loginAccount,
  logoutAccount,
  normalizeBaseUrl,
  readStoredSession,
  registerAccount,
  saveGameCredentials,
} from "./api";
import type { AuthSession } from "./types";
import { useServerStatus } from "./hooks/useServerStatus";
import { errorMessage } from "./utils/format";
import { AuthScreen } from "./components/auth/AuthScreen";
import { AppShell } from "./components/layout/AppShell";
import { Toast } from "./components/ui/Toast";

/**
 * Raíz del launcher. Mantiene la sesión, la API configurada y la carpeta del juego;
 * cada pantalla y tarjeta vive en su propio componente dentro de `src/components/`.
 */
export default function App() {
  const [apiUrl, setApiUrl] = useState(() => normalizeBaseUrl(localStorage.getItem(API_STORAGE_KEY) || DEFAULT_API_BASE_URL));
  const [session, setSession] = useState<AuthSession | null>(() => readStoredSession());
  const [gamePath, setGamePath] = useState(() => localStorage.getItem(GAME_PATH_STORAGE_KEY) || "");
  const [notice, setNotice] = useState<string | null>(null);
  const [prefillUsername, setPrefillUsername] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  // La contraseña vive solo en memoria mientras la sesión está abierta.
  const gamePasswordRef = useRef<string | null>(null);
  const { health, healthError, realm, refresh } = useServerStatus(apiUrl);

  useEffect(() => {
    if (localStorage.getItem(GAME_PATH_STORAGE_KEY)) return;
    void getDefaultGamePath().then((detected) => {
      if (!detected) return;
      setGamePath(detected);
      localStorage.setItem(GAME_PATH_STORAGE_KEY, detected);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function handleLogin(username: string, password: string, remember = false) {
    const nextSession = await loginAccount(apiUrl, username, password);
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
    setNotice(null);
    gamePasswordRef.current = password;
    try {
      if (remember) await saveGameCredentials(nextSession.account.username, password);
      else await forgetGameCredentials(nextSession.account.username);
    } catch (credentialError) {
      setToast(errorMessage(credentialError));
    }
  }

  async function handleRegister(username: string, password: string, email: string): Promise<string> {
    const account = await registerAccount(apiUrl, { username, password, email: email || undefined });
    setPrefillUsername(account.username);
    return account.username;
  }

  function handleLogout() {
    if (session) void logoutAccount(apiUrl, session.token).catch(() => undefined);
    localStorage.removeItem(SESSION_STORAGE_KEY);
    gamePasswordRef.current = null;
    setSession(null);
    setNotice(null);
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
      localStorage.removeItem(SESSION_STORAGE_KEY);
      gamePasswordRef.current = null;
      setSession(null);
      setNotice("Dirección de API cambiada. Inicia sesión de nuevo para crear una sesión en el nuevo servidor.");
    }
    void refresh(normalized);
  }

  async function handlePlay() {
    if (!session || !gamePath) {
      setToast("Elige primero la carpeta del juego.");
      return;
    }
    setLaunching(true);
    try {
      const result = await launchGame(gamePath, session.account.username, gamePasswordRef.current);
      if (!result.autoLogin) setToast(result.message);
    } catch (launchError) {
      setToast(errorMessage(launchError));
    } finally {
      setLaunching(false);
    }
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
          onLogout={handleLogout}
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
          onCheckApi={() => void refresh(apiUrl)}
        />
      )}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}
