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
  if (gold > 0) return `${gold.toLocaleString("es")}g ${silver}s ${copper}c`;
  if (silver > 0) return `${silver}s ${copper}c`;
  return `${copper}c`;
}

/** Primera grafía visible de un nombre: no parte emojis ni caracteres compuestos. */
export function nameInitial(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "?";
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: string }) => { segment: (input: string) => Iterable<{ segment: string }> } }).Segmenter;
  let first = "";
  if (Segmenter) {
    first = new Segmenter("es", { granularity: "grapheme" }).segment(trimmed)[Symbol.iterator]().next().value?.segment ?? "";
  }
  if (!first) first = Array.from(trimmed)[0] ?? "";
  return first ? first.toLocaleUpperCase("es") : "?";
}

/** Formatea FOC con dos decimales como máximo (1 FOC = 100 centiFOC). */
export function formatFoc(value: number, minimumFractionDigits = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString("es", { minimumFractionDigits, maximumFractionDigits: 2 });
}

/** Convierte un texto decimal de FOC (coma o punto, hasta dos decimales) a centiFOC. */
export function focInputToCenti(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const centi = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(centi) ? centi : null;
}

/** Convierte centiFOC a un texto editable con dos decimales. */
export function focCentiToInput(centi: number): string {
  const safe = Number.isFinite(centi) ? Math.round(centi) : 0;
  const sign = safe < 0 ? "-" : "";
  const absolute = Math.abs(safe);
  const whole = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, "0");
  return `${sign}${whole}.${fraction}`;
}

/** Cobre equivalente a una cantidad en centiFOC según la tasa de cobre por 1 FOC. */
export function copperForFocCenti(centi: number, copperPerFoc: number, roundUp = true): number {
  if (!Number.isSafeInteger(centi) || !Number.isSafeInteger(copperPerFoc) || centi <= 0 || copperPerFoc <= 0) return 0;
  const product = BigInt(centi) * BigInt(copperPerFoc);
  const copper = roundUp ? (product + 99n) / 100n : product / 100n;
  if (copper <= 0n || copper > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
  return Number(copper);
}
