import type { Session } from "./api";

const KEY = "forja.web.session.v1";

/** Lee la sesión guardada; devuelve null si caducó o está corrupta. */
export function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (!parsed || typeof parsed.token !== "string" || typeof parsed.expiresAt !== "number" || !parsed.account) return null;
    if (parsed.expiresAt * 1000 <= Date.now()) {
      localStorage.removeItem(KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Guarda la sesión si el almacenamiento lo permite; devuelve false si falla, sin lanzar. */
export function storeSession(session: Session): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Sin acceso a localStorage no hay nada que limpiar.
  }
}
