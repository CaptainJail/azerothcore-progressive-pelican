import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetManager } from "@roboto_/wotlk-viewer-core";
import type { CharacterAppearance, CharacterSummary } from "../types";
import { getCharacterAppearance, getViewerStatus, prepareViewer } from "../api";
import { errorMessage } from "../utils/format";
import { loadImage, portraitKey, saveImage } from "../utils/portraitCache";

export type PortraitStatus = "idle" | "loading" | "preparing" | "generating" | "ready" | "error";

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function webgl2Available(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");
    if (!context) return false;
    const extension = (context as WebGLRenderingContext).getExtension("WEBGL_lose_context");
    extension?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function scheduleIdle(callback: () => void): () => void {
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
  const cancelIdle = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
  if (typeof idle === "function" && typeof cancelIdle === "function") {
    const id = idle(callback, { timeout: 2000 });
    return () => cancelIdle(id);
  }
  const timer = window.setTimeout(callback, 650);
  return () => window.clearTimeout(timer);
}

/** Descarga la apariencia, usa el retrato cacheado si existe y coordina el render una sola vez. */
export function useCharacterPortrait(apiUrl: string, token: string, character: CharacterSummary | null, gamePath: string, portraitAvailable: boolean) {
  const [appearance, setAppearance] = useState<CharacterAppearance | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<PortraitStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [assets, setAssets] = useState<AssetManager | null>(null);
  const [renderAppearance, setRenderAppearance] = useState<CharacterAppearance | null>(null);
  const appearanceRef = useRef<CharacterAppearance | null>(null);
  const runRef = useRef(0);
  const attemptedRef = useRef<string | null>(null);

  useEffect(() => {
    runRef.current += 1;
    const run = runRef.current;
    setAppearance(null);
    appearanceRef.current = null;
    setUrl(null);
    setError(null);
    setMessage(null);
    setAssets(null);
    setRenderAppearance(null);
    attemptedRef.current = null;
    if (!character) {
      setStatus("idle");
      return;
    }
    setStatus("loading");
    let cancelled = false;
    getCharacterAppearance(apiUrl, token, character.guid)
      .then(async (result) => {
        if (cancelled || run !== runRef.current) return;
        setAppearance(result);
        appearanceRef.current = result;
        const cached = await loadImage(portraitKey(character.guid, result.portraitHash));
        if (cancelled || run !== runRef.current) return;
        if (cached) {
          setUrl(cached);
          setStatus("ready");
        } else {
          setStatus("idle");
        }
      })
      .catch((loadError) => {
        if (cancelled || run !== runRef.current) return;
        setStatus("error");
        setError(errorMessage(loadError));
      });
    return () => {
      cancelled = true;
      // Cancela cualquier generación en curso si cambia el personaje o se desmonta el hook.
      runRef.current += 1;
    };
  }, [apiUrl, token, character?.guid]);

  const generate = useCallback(async () => {
    if (!character || !gamePath || status === "loading" || status === "preparing" || status === "generating") return;
    const run = ++runRef.current;
    const stale = () => run !== runRef.current;
    setError(null);
    setMessage("Preparando apariencia.");
    setStatus("loading");
    try {
      let current = appearanceRef.current;
      if (!current) {
        current = await getCharacterAppearance(apiUrl, token, character.guid);
        if (stale()) return;
        appearanceRef.current = current;
        setAppearance(current);
      }
      if (!webgl2Available()) throw new Error("La vista previa 3D requiere WebGL2 activado en este equipo.");
      let viewer = await getViewerStatus(gamePath);
      if (stale()) return;
      if (viewer.state === "missing") {
        setMessage("Preparando los modelos 3D del cliente.");
        viewer = await prepareViewer(gamePath);
        if (stale()) return;
      }
      let attempts = 0;
      while (viewer.state === "preparing" && attempts < 40) {
        if (stale()) return;
        setStatus("preparing");
        setMessage(viewer.message || "Extrayendo modelos y texturas del cliente.");
        await sleep(2500);
        if (stale()) return;
        viewer = await getViewerStatus(gamePath);
        attempts += 1;
      }
      if (stale()) return;
      if (viewer.state !== "ready" || !viewer.baseUrl) {
        throw new Error(viewer.message || "Los modelos 3D todavía no están disponibles.");
      }
      setMessage("Renderizando retrato.");
      setStatus("generating");
      const { AssetManager, HttpDataSource } = await import("@roboto_/wotlk-viewer-core");
      if (stale()) return;
      setAssets(new AssetManager(new HttpDataSource(`${viewer.baseUrl}/data`)));
      setRenderAppearance(current);
    } catch (generateError) {
      if (stale()) return;
      setStatus("error");
      setError(errorMessage(generateError));
      setAssets(null);
      setRenderAppearance(null);
    }
  }, [apiUrl, token, character, gamePath, status]);

  useEffect(() => {
    if (!character || !gamePath || !portraitAvailable || !appearance || status !== "idle" || url) return;
    const attemptKey = `${character.guid}:${appearance.portraitHash}:${gamePath}`;
    if (attemptedRef.current === attemptKey) return;
    attemptedRef.current = attemptKey;
    const cancelIdle = scheduleIdle(() => { void generate(); });
    return cancelIdle;
  }, [character, gamePath, portraitAvailable, appearance, status, url, generate]);

  const complete = useCallback((dataUrl: string) => {
    if (!character || !appearanceRef.current) return;
    void saveImage(portraitKey(character.guid, appearanceRef.current.portraitHash), dataUrl);
    setUrl(dataUrl);
    setStatus("ready");
    setMessage(null);
    setError(null);
    setAssets(null);
    setRenderAppearance(null);
  }, [character]);

  const fail = useCallback((renderError: unknown) => {
    setStatus("error");
    setError(errorMessage(renderError));
    setMessage(null);
    setAssets(null);
    setRenderAppearance(null);
  }, []);

  return {
    appearance,
    url,
    status,
    message,
    error,
    assets,
    renderAppearance,
    generate,
    complete,
    fail,
  };
}

export { portraitKey };
