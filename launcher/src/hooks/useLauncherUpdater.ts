import { useCallback, useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauri } from "../api";
import { errorMessage } from "../utils/format";

export interface LauncherUpdaterState {
  checking: boolean;
  available: boolean;
  installing: boolean;
  version: string | null;
  notes: string | null;
  progress: number;
  error: string | null;
}

const INITIAL_STATE: LauncherUpdaterState = {
  checking: false,
  available: false,
  installing: false,
  version: null,
  notes: null,
  progress: 0,
  error: null,
};

/** Busca e instala actualizaciones firmadas del launcher mediante Tauri Updater. */
export function useLauncherUpdater() {
  const [state, setState] = useState<LauncherUpdaterState>(INITIAL_STATE);
  const pendingRef = useRef<Update | null>(null);
  const installingRef = useRef(false);

  const checkForUpdates = useCallback(async () => {
    if (!isTauri()) return;
    setState((current) => ({ ...current, checking: true, error: null }));
    try {
      const update = await check();
      if (!update) {
        setState((current) => ({ ...current, checking: false, available: false }));
        return;
      }
      if (pendingRef.current) void pendingRef.current.close().catch(() => undefined);
      pendingRef.current = update;
      setState({
        checking: false,
        available: true,
        installing: false,
        version: update.version,
        notes: update.body ?? null,
        progress: 0,
        error: null,
      });
    } catch {
      // En desarrollo o sin conexión no se muestra un aviso molesto; se reintenta al pulsar.
      setState((current) => ({ ...current, checking: false }));
    }
  }, []);

  const installUpdate = useCallback(async () => {
    const update = pendingRef.current;
    if (!update || installingRef.current) return;
    installingRef.current = true;
    setState((current) => ({ ...current, installing: true, error: null, progress: 0 }));
    let total = 0;
    let downloaded = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          downloaded = 0;
          setState((current) => ({ ...current, progress: total > 0 ? 0 : 5 }));
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
          setState((current) => ({ ...current, progress: percent }));
        } else if (event.event === "Finished") {
          setState((current) => ({ ...current, progress: 100 }));
        }
      });
      await relaunch();
    } catch (installError) {
      installingRef.current = false;
      setState((current) => ({ ...current, installing: false, error: errorMessage(installError) }));
    }
  }, []);

  const dismissUpdate = useCallback(() => {
    if (pendingRef.current) {
      void pendingRef.current.close().catch(() => undefined);
      pendingRef.current = null;
    }
    setState((current) => ({ ...current, available: false, error: null }));
  }, []);

  useEffect(() => {
    void checkForUpdates();
    return () => {
      if (pendingRef.current) void pendingRef.current.close().catch(() => undefined);
    };
  }, [checkForUpdates]);

  return { ...state, checkForUpdates, installUpdate, dismissUpdate };
}
