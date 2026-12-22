import { useEffect, useState } from "react";
import {
  API_STORAGE_KEY,
  DEFAULT_API_BASE_URL,
  GAME_PATH_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  chooseGameDirectory,
  loginAccount,
  normalizeBaseUrl,
  readStoredSession,
  registerAccount,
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
  const { health, healthError, realm, refresh } = useServerStatus(apiUrl);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function handleLogin(username: string, password: string) {
    const nextSession = await loginAccount(apiUrl, username, password);
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
    setNotice(null);
  }

  async function handleRegister(username: string, password: string, email: string): Promise<string> {
    const account = await registerAccount(apiUrl, { username, password, email: email || undefined });
    setPrefillUsername(account.username);
    return account.username;
  }

  function handleLogout() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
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
      setSession(null);
      setNotice("Dirección de API cambiada. Inicia sesión de nuevo para crear una sesión en el nuevo servidor.");
    }
    void refresh(normalized);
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
