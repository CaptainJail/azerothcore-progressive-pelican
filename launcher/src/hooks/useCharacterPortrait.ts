import { useCallback, useEffect, useRef, useState } from "react";
import { AssetManager, HttpDataSource } from "@roboto_/wotlk-viewer-core";
import type { CharacterAppearance, CharacterSummary } from "../types";
import { getCharacterAppearance, getViewerStatus, prepareViewer } from "../api";
import { errorMessage } from "../utils/format";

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

function portraitKey(guid: number, hash: string): string {
  return `forja.portrait.v1.${guid}.${hash}`;
}

/** Descarga la apariencia, usa el retrato cacheado si existe y coordina el render una sola vez. */
export function useCharacterPortrait(apiUrl: string, token: string, character: CharacterSummary | null, gamePath: string) {
  const [appearance, setAppearance] = useState<CharacterAppearance | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<PortraitStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [assets, setAssets] = useState<AssetManager | null>(null);
  const [renderAppearance, setRenderAppearance] = useState<CharacterAppearance | null>(null);
  const appearanceRef = useRef<CharacterAppearance | null>(null);
  const runRef = useRef(0);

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
    if (!character) {
      setStatus("idle");
      return;
    }
    setStatus("loading");
    let cancelled = false;
    getCharacterAppearance(apiUrl, token, character.guid)
      .then((result) => {
        if (cancelled || run !== runRef.current) return;
        setAppearance(result);
        appearanceRef.current = result;
        const cached = localStorage.getItem(portraitKey(character.guid, result.portraitHash));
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
    return () => { cancelled = true; };
  }, [apiUrl, token, character?.guid]);

  const generate = useCallback(async () => {
    if (!character || !gamePath || status === "loading" || status === "preparing" || status === "generating") return;
    const run = ++runRef.current;
    setError(null);
    setMessage("Preparando apariencia…");
    setStatus("loading");
    try {
      let current = appearanceRef.current;
      if (!current) {
        current = await getCharacterAppearance(apiUrl, token, character.guid);
        appearanceRef.current = current;
        setAppearance(current);
      }
      if (!webgl2Available()) throw new Error("La vista previa 3D requiere WebGL2 activado en este equipo.");
      let viewer = await getViewerStatus(gamePath);
      if (viewer.state === "missing") {
        setMessage("Preparando los modelos 3D del cliente…");
        viewer = await prepareViewer(gamePath);
      }
      let attempts = 0;
      while (viewer.state === "preparing" && attempts < 360) {
        if (run !== runRef.current) return;
        setStatus("preparing");
        setMessage(viewer.message || "Extrayendo modelos y texturas del cliente…");
        await sleep(2500);
        viewer = await getViewerStatus(gamePath);
        attempts += 1;
      }
      if (run !== runRef.current) return;
      if (viewer.state !== "ready" || !viewer.baseUrl) {
        throw new Error(viewer.message || "Los modelos 3D todavía no están disponibles.");
      }
      setMessage("Renderizando retrato…");
      setStatus("generating");
      setAssets(new AssetManager(new HttpDataSource(`${viewer.baseUrl}/data`)));
      setRenderAppearance(current);
    } catch (generateError) {
      if (run !== runRef.current) return;
      setStatus("error");
      setError(errorMessage(generateError));
      setAssets(null);
      setRenderAppearance(null);
    }
  }, [apiUrl, token, character, gamePath, status]);

  const complete = useCallback((dataUrl: string) => {
    if (!character || !appearanceRef.current) return;
    try {
      localStorage.setItem(portraitKey(character.guid, appearanceRef.current.portraitHash), dataUrl);
    } catch {
      // Si localStorage está lleno, el retrato sigue disponible durante esta sesión.
    }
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
