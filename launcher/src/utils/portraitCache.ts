import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../api";

const LEGACY_PREFIX = "forja.portrait.";
const VERSION = "v2";
const MAX_LOCAL_ENTRIES = 48;
const BASE64_MARKER = ";base64,";

// Caché única de imágenes del visor (retratos propios, retratos del mercado y miniaturas de monturas):
// memoria de la sesión + disco de Tauri (shop_thumbs.rs) o localStorage en el navegador (solo retratos propios).
const memory = new Map<string, string>();
const failed = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Clave de un retrato o miniatura: cambia con el personaje/objeto, su equipo, la pose/cliente y la versión. */
export function portraitKey(guid: number, hash: string, scope = "own"): string {
  return `portrait:${VERSION}:${guid}:${hash}:${scope}`;
}

/** Solo los retratos propios se guardan en localStorage cuando no hay Tauri. */
function usesLocalStorage(key: string): boolean {
  return key.startsWith(`portrait:${VERSION}:`) && key.endsWith(":own");
}

export function getCachedImage(key: string | null): string | null {
  return key ? memory.get(key) ?? null : null;
}

export function imageFailed(key: string): boolean {
  return failed.has(key);
}

export function failImage(key: string): void {
  if (failed.has(key)) return;
  failed.add(key);
  emit();
}

export function rememberImage(key: string, dataUrl: string): void {
  if (memory.has(key)) return;
  memory.set(key, dataUrl);
  emit();
}

/** Lee la imagen de memoria, del disco de Tauri o de localStorage (navegador). */
export async function loadImage(key: string): Promise<string | null> {
  const cached = memory.get(key);
  if (cached) return cached;
  let stored: string | null = null;
  if (isTauri()) {
    try {
      const base64 = await invoke<string | null>("shop_thumb_get", { key });
      if (base64) stored = `data:${base64.startsWith("UklGR") ? "image/webp" : "image/png"};base64,${base64}`;
    } catch {
      stored = null;
    }
  } else if (usesLocalStorage(key)) {
    try {
      stored = localStorage.getItem(key);
    } catch {
      stored = null;
    }
  }
  if (!stored) return null;
  if (!memory.has(key)) {
    memory.set(key, stored);
    emit();
  }
  return stored;
}

function storeLocal(key: string, dataUrl: string): void {
  try {
    const guidPrefix = key.split(":").slice(0, 3).join(":") + ":";
    for (const existing of Object.keys(localStorage)) {
      if (existing.startsWith(`portrait:${VERSION}:`) && existing.startsWith(guidPrefix) && existing !== key) {
        localStorage.removeItem(existing);
      }
    }
    localStorage.setItem(key, dataUrl);
    const keys = Object.keys(localStorage).filter((name) => name.startsWith(`portrait:${VERSION}:`));
    if (keys.length > MAX_LOCAL_ENTRIES) keys.slice(0, keys.length - MAX_LOCAL_ENTRIES).forEach((name) => localStorage.removeItem(name));
  } catch {
    // Si localStorage está lleno, la imagen sigue disponible durante esta sesión.
  }
}

/** Guarda la imagen en memoria y en la caché persistente (disco de Tauri o localStorage). */
export async function saveImage(key: string, dataUrl: string): Promise<void> {
  rememberImage(key, dataUrl);
  const marker = dataUrl.indexOf(BASE64_MARKER);
  if (marker < 0) return;
  if (isTauri()) {
    try {
      await invoke("shop_thumb_put", { key, dataBase64: dataUrl.slice(marker + BASE64_MARKER.length) });
    } catch {
      // La imagen sigue disponible en memoria aunque falle el guardado en disco.
    }
    return;
  }
  if (usesLocalStorage(key)) storeLocal(key, dataUrl);
}

export function useCachedImage(key: string | null): string | null {
  return useSyncExternalStore(subscribe, () => getCachedImage(key), () => null);
}

export function clearImageMemory(): void {
  memory.clear();
  failed.clear();
  emit();
}

/** Elimina retratos de versiones anteriores guardados en localStorage (v1 y claves forja.portrait.*). */
export function purgeLegacyPortraits(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(LEGACY_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Sin acceso a localStorage.
  }
}
