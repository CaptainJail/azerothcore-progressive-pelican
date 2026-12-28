import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../api";
import { clearImageMemory } from "./portraitCache";

export interface MountThumbJob {
  key: string;
  displayId: number;
}

export interface ThumbStats {
  count: number;
  bytes: number;
  maxBytes: number;
  maxEntries: number;
}

/** Clave de caché: cambia con la montura, el cliente y la versión del visor. */
export function mountThumbKey(displayId: number, scope: string): string {
  return `v1:${displayId}:${scope}`;
}

export async function getMountThumbStats(): Promise<ThumbStats> {
  if (!isTauri()) return { count: 0, bytes: 0, maxBytes: 0, maxEntries: 0 };
  return await invoke<ThumbStats>("shop_thumb_stats");
}

/** Vacía la caché de miniaturas y retratos (memoria + disco de Tauri). */
export async function clearMountThumbs(): Promise<number> {
  clearImageMemory();
  if (!isTauri()) return 0;
  return await invoke<number>("shop_thumb_clear");
}
