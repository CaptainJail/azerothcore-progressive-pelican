import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_GAME_PROFILE,
  cancelGameOperation,
  getGamePatches,
  getGameState,
  getLatestGame,
  installGame,
  isTauri,
  subscribeDistributionProgress,
  updateGame,
} from "../api";
import type { DistributionProgress, LocalState, ReleaseManifest } from "../types";
import { errorMessage } from "../utils/format";

export type SyncOperation = "install" | "update" | null;

export type GameDistribution = ReturnType<typeof useGameDistribution>;

/** Descarga del juego completo, parches e instalación local. */
export function useGameDistribution(apiUrl: string, gamePath: string) {
  const [latest, setLatest] = useState<ReleaseManifest | null>(null);
  const [patches, setPatches] = useState<ReleaseManifest[]>([]);
  const [localState, setLocalState] = useState<LocalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [localStateError, setLocalStateError] = useState<string | null>(null);
  const [operation, setOperation] = useState<SyncOperation>(null);
  const requestRef = useRef(0);
  const operationRef = useRef(false);
  const [progress, setProgress] = useState<DistributionProgress | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const desktop = isTauri();

  const refresh = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    setLocalStateError(null);
    try {
      const [gameManifest, patchList] = await Promise.all([
        getLatestGame(apiUrl, DEFAULT_GAME_PROFILE),
        getGamePatches(apiUrl, DEFAULT_GAME_PROFILE),
      ]);
      if (requestId !== requestRef.current) return;
      setLatest(gameManifest);
      setPatches(patchList);
      if (gamePath) {
        try {
          const state = await getGameState(gamePath);
          if (requestId === requestRef.current) setLocalState(state);
        } catch (localError) {
          if (requestId === requestRef.current) {
            setLocalState(null);
            setLocalStateError(errorMessage(localError));
          }
        }
      } else {
        setLocalState(null);
      }
    } catch (loadError) {
      if (requestId === requestRef.current) setError(errorMessage(loadError));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [apiUrl, gamePath]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setNotice(null);
    setOperationError(null);
    setProgress(null);
  }, [gamePath]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    void subscribeDistributionProgress((next) => {
      if (active) setProgress(next);
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    }).catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const run = useCallback(async (kind: "install" | "update") => {
    // Guardia síncrona: dos clics antes del re-render no lanzan dos instalaciones.
    if (operationRef.current) return;
    operationRef.current = true;
    setOperationError(null);
    setNotice(null);
    setProgress(null);
    setOperation(kind);
    try {
      const report = kind === "install"
        ? await installGame(apiUrl, DEFAULT_GAME_PROFILE, gamePath)
        : await updateGame(apiUrl, DEFAULT_GAME_PROFILE, gamePath);
      if (kind === "install") {
        setNotice(`Juego ${report.version} instalado y verificado. Archivos descargados: ${report.downloadedFiles}; ya correctos: ${report.skippedFiles}.`);
      } else if (report.upToDate) {
        setNotice(`La instalación ${report.version} ya está al día.`);
      } else {
        setNotice(`Parches aplicados: ${report.patchesApplied.join(", ")}. Versión instalada: ${report.version}.`);
      }
      await refresh();
    } catch (operationFailure) {
      setOperationError(errorMessage(operationFailure));
    } finally {
      operationRef.current = false;
      setProgress(null);
      setOperation(null);
    }
  }, [apiUrl, gamePath, refresh]);

  const cancel = useCallback(async () => {
    try {
      await cancelGameOperation();
    } catch {
      // Si la operación ya terminó, no hay nada que cancelar.
    }
  }, []);

  const totalGameBytes = latest ? latest.files.reduce((sum, file) => sum + file.size, 0) : 0;
  const applicablePatches = localState ? patches.filter((patch) => patch.baseVersion === localState.version) : [];

  return {
    latest,
    patches,
    localState,
    loading,
    error,
    localStateError,
    operation,
    progress,
    notice,
    operationError,
    desktop,
    totalGameBytes,
    applicablePatches,
    refresh,
    install: () => run("install"),
    update: () => run("update"),
    cancel,
  };
}
