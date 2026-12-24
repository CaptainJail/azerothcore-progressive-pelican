export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "No se pudo completar la operación.";
}

export function formatDate(unixSeconds: number): string {
  try {
    return new Intl.DateTimeFormat("es", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(unixSeconds * 1000));
  } catch {
    return "—";
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 2)} ${units[unit]}`;
}

export function folderNameFromPath(value: string): string {
  return value.split(/[\\/]/).filter(Boolean).slice(-1)[0] ?? "";
}

export function formatPercent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(100, value)))}%`;
}

export function formatSpeed(bytesPerSecond: number | undefined): string {
  if (!Number.isFinite(bytesPerSecond) || !bytesPerSecond || bytesPerSecond <= 0) return "";
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatEta(seconds: number | undefined): string {
  if (!Number.isFinite(seconds) || !seconds || seconds <= 0) return "";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${Math.round(seconds % 60)} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function formatXp(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}k`;
  return Math.floor(value).toLocaleString("es");
}

export function xpPercent(intoLevel: number, forNextLevel: number): number {
  if (!Number.isFinite(forNextLevel) || forNextLevel <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((Math.max(0, intoLevel) / forNextLevel) * 100)));
}

export function moneyParts(copperValue: number): { gold: number; silver: number; copper: number } {
  const copper = Math.max(0, Math.floor(Number.isFinite(copperValue) ? copperValue : 0));
  return { gold: Math.floor(copper / 10000), silver: Math.floor((copper % 10000) / 100), copper: copper % 100 };
}

export function formatMoney(copperValue: number): string {
  const { gold, silver, copper } = moneyParts(copperValue);
  if (gold > 0) return `${gold}g ${silver}s ${copper}c`;
  if (silver > 0) return `${silver}s ${copper}c`;
  return `${copper}c`;
}
