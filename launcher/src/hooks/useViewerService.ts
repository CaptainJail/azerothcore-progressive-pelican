import { useEffect, useState } from "react";
import type { AssetManager } from "@roboto_/wotlk-viewer-core";
import { getViewerStatus, prepareViewer } from "../api";

export type ViewerServiceState = "idle" | "preparing" | "ready" | "error" | "unavailable" | "timeout";

export interface ViewerService {
  state: ViewerServiceState;
  baseUrl: string | null;
  assets: AssetManager | null;
  message: string | null;
  fingerprint: string | null;
  cacheVersion: number | null;
}

interface ViewerServiceOptions {
  /** Si el visor no está preparado, lo prepara automáticamente (por defecto sí). */
  autoPrepare?: boolean;
  /** Retrasa el primer sondeo hasta que el hilo principal esté libre. */
  defer?: boolean;
}

const POLL_MS = 3500;
const MAX_ATTEMPTS = 40;
const INITIAL: ViewerService = { state: "idle", baseUrl: null, assets: null, message: null, fingerprint: null, cacheVersion: null };

function scheduleIdle(callback: () => void): () => void {
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
  const cancelIdle = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
  if (typeof idle === "function" && typeof cancelIdle === "function") {
    const id = idle(callback, { timeout: 2000 });
    return () => cancelIdle(id);
  }
  const timer = window.setTimeout(callback, 400);
  return () => window.clearTimeout(timer);
}

/**
 * Servicio único del visor 3D local: consulta estado, prepara bajo demanda (con tope de intentos
 * y sondeo acotado) y crea el AssetManager cuando está listo. Compartido por Bazar, Cuenta y Mercado.
 */
export function useViewerService(gamePath: string, enabled: boolean, options: ViewerServiceOptions = {}): ViewerService {
  const autoPrepare = options.autoPrepare !== false;
  const defer = options.defer === true;
  const [state, setState] = useState<ViewerService>(INITIAL);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let cancelIdle: (() => void) | undefined;
    setState(INITIAL);
    if (!enabled || !gamePath) return;

    async function resolveAssets(baseUrl: string, fingerprint: string | null, cacheVersion: number | null) {
      try {
        const { AssetManager, HttpDataSource } = await import("@roboto_/wotlk-viewer-core");
        if (!active) return;
        setState({ state: "ready", baseUrl, assets: new AssetManager(new HttpDataSource(`${baseUrl}/data`)), message: null, fingerprint, cacheVersion });
      } catch (error) {
        if (active) {
          setState({
            state: "error",
            baseUrl: null,
            assets: null,
            message: error instanceof Error ? error.message : "No se pudo cargar el visor 3D.",
            fingerprint: null,
            cacheVersion: null,
          });
        }
      }
    }

    async function load(attempt: number) {
      try {
        let status = await getViewerStatus(gamePath);
        if (!active) return;
        if (status.state === "missing") {
          if (!autoPrepare) {
            setState({ state: "preparing", baseUrl: null, assets: null, message: status.message ?? null, fingerprint: null, cacheVersion: null });
            return;
          }
          status = await prepareViewer(gamePath);
          if (!active) return;
        }
        const fingerprint = status.fingerprint ?? null;
        const cacheVersion = status.cacheVersion ?? null;
        if (status.state === "ready" && status.baseUrl) {
          await resolveAssets(status.baseUrl, fingerprint, cacheVersion);
          return;
        }
        if (status.state === "preparing" && attempt < MAX_ATTEMPTS) {
          setState({ state: "preparing", baseUrl: null, assets: null, message: status.message ?? null, fingerprint, cacheVersion });
          timer = window.setTimeout(() => void load(attempt + 1), POLL_MS);
          return;
        }
        setState({
          state: status.state === "preparing" ? "timeout" : status.state === "error" ? "error" : "unavailable",
          baseUrl: null,
          assets: null,
          message: status.state === "preparing" ? "El visor 3D sigue preparándose; vuelve a intentarlo en unos minutos." : status.message ?? null,
          fingerprint,
          cacheVersion,
        });
      } catch (error) {
        if (active) {
          setState({
            state: "error",
            baseUrl: null,
            assets: null,
            message: error instanceof Error ? error.message : "No se pudo preparar el visor 3D.",
            fingerprint: null,
            cacheVersion: null,
          });
        }
      }
    }

    if (defer) cancelIdle = scheduleIdle(() => { if (active) void load(0); });
    else void load(0);

    return () => {
      active = false;
      cancelIdle?.();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [autoPrepare, defer, enabled, gamePath]);

  return state;
}
