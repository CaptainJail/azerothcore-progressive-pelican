import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AssetManager } from "@roboto_/wotlk-viewer-core";
import type { CharacterAppearance, CharacterSummary } from "../types";
import { getCharacterAppearance } from "../api";
import { loadImage, portraitKey, saveImage } from "../utils/portraitCache";
import { useViewerService } from "./useViewerService";
import type { AccountPortraitJob } from "../components/account/AccountPortraitStudio";

type AppearanceEntry = { status: "ready"; appearance: CharacterAppearance } | { status: "error" };
const APPEARANCE_CONCURRENCY = 3;

interface AccountPortraits {
  portraits: Record<number, string>;
  jobs: AccountPortraitJob[];
  assets: AssetManager | null;
  complete: (guid: number, dataUrl: string) => void;
  fail: (guid: number) => void;
}

/**
 * Retratos 3D de todos los personajes de la cuenta: apariencia por API (con concurrencia limitada),
 * caché local compartida con la topbar y cola de render para los que aún no tienen imagen.
 */
export function useAccountPortraits(
  apiUrl: string,
  token: string,
  characters: CharacterSummary[] | null,
  gamePath: string,
  enabled: boolean,
): AccountPortraits {
  const [portraits, setPortraits] = useState<Record<number, string>>({});
  const [appearances, setAppearances] = useState<Record<number, AppearanceEntry>>({});
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const requestedRef = useRef<Set<number>>(new Set());
  const mountedRef = useRef(true);
  // El visor se prepara en tiempo libre para no bloquear la apertura de Cuenta.
  const viewer = useViewerService(gamePath, enabled, { autoPrepare: true, defer: true });
  const assets = viewer.assets;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Apariencia de cada personaje (máximo 3 peticiones simultáneas) y lectura de la caché local.
  useEffect(() => {
    const pending = (characters ?? []).filter((character) => !requestedRef.current.has(character.guid));
    if (pending.length === 0) return;
    let cancelled = false;
    let cursor = 0;
    for (const character of pending) requestedRef.current.add(character.guid);

    async function worker() {
      while (!cancelled) {
        const index = cursor;
        cursor += 1;
        if (index >= pending.length) return;
        const character = pending[index];
        try {
          const appearance = await getCharacterAppearance(apiUrl, token, character.guid);
          if (cancelled || !mountedRef.current) return;
          setAppearances((previous) => ({ ...previous, [character.guid]: { status: "ready", appearance } }));
          const cached = await loadImage(portraitKey(character.guid, appearance.portraitHash));
          if (cancelled || !mountedRef.current) return;
          if (cached) setPortraits((previous) => previous[character.guid] ? previous : { ...previous, [character.guid]: cached });
        } catch {
          // Se permite reintentar en la próxima actualización de la lista.
          requestedRef.current.delete(character.guid);
          if (!cancelled && mountedRef.current) setAppearances((previous) => ({ ...previous, [character.guid]: { status: "error" } }));
        }
      }
    }

    const workers = Array.from({ length: Math.min(APPEARANCE_CONCURRENCY, pending.length) }, () => worker());
    void Promise.all(workers);
    return () => { cancelled = true; };
  }, [apiUrl, token, characters]);

  const jobs = useMemo<AccountPortraitJob[]>(() => {
    if (!assets || !characters) return [];
    const list: AccountPortraitJob[] = [];
    for (const character of characters) {
      if (portraits[character.guid] || failed[character.guid]) continue;
      const entry = appearances[character.guid];
      if (entry?.status === "ready") list.push({ guid: character.guid, appearance: entry.appearance });
    }
    return list;
  }, [appearances, assets, characters, failed, portraits]);

  const complete = useCallback((guid: number, dataUrl: string) => {
    const entry = appearances[guid];
    if (entry?.status === "ready") void saveImage(portraitKey(guid, entry.appearance.portraitHash), dataUrl);
    setPortraits((previous) => ({ ...previous, [guid]: dataUrl }));
  }, [appearances]);

  const fail = useCallback((guid: number) => {
    setFailed((previous) => ({ ...previous, [guid]: true }));
  }, []);

  return { portraits, jobs, assets, complete, fail };
}
