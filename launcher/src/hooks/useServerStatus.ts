import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_REALM_HOST, apiHealth, checkRealm, isTauri } from "../api";
import type { Health, RealmStatus } from "../types";
import { errorMessage } from "../utils/format";

/** Estado de la API del launcher y de los puertos del reino. */
export function useServerStatus(apiUrl: string) {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [realm, setRealm] = useState<RealmStatus | null>(null);
  const requestRef = useRef(0);

  const refresh = useCallback(async (targetUrl = apiUrl) => {
    const requestId = ++requestRef.current;
    setHealthError(null);
    try {
      const result = await apiHealth(targetUrl);
      if (requestId !== requestRef.current) return;
      setHealth(result);
      if (isTauri()) {
        try {
          const realmResult = await checkRealm(DEFAULT_REALM_HOST);
          if (requestId === requestRef.current) setRealm(realmResult);
        } catch {
          if (requestId === requestRef.current) setRealm(null);
        }
      } else {
        setRealm(null);
      }
    } catch (error) {
      if (requestId !== requestRef.current) return;
      setHealth(null);
      setRealm(null);
      setHealthError(errorMessage(error));
    }
  }, [apiUrl]);

  useEffect(() => {
    requestRef.current += 1;
    setHealth(null);
    setRealm(null);
    setHealthError(null);
    void refresh(apiUrl);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(apiUrl); }, 30000);
    return () => {
      requestRef.current += 1;
      window.clearInterval(timer);
    };
  }, [apiUrl, refresh]);

  return { health, healthError, realm, refresh };
}
