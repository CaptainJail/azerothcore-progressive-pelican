import { useCallback, useEffect, useState } from "react";
import { DEFAULT_REALM_HOST, apiHealth, checkRealm, isTauri } from "../api";
import type { Health, RealmStatus } from "../types";
import { errorMessage } from "../utils/format";

/** Estado de la API del launcher y de los puertos del reino. */
export function useServerStatus(apiUrl: string) {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [realm, setRealm] = useState<RealmStatus | null>(null);

  const refresh = useCallback(async (targetUrl = apiUrl) => {
    setHealthError(null);
    try {
      const result = await apiHealth(targetUrl);
      setHealth(result);
      if (isTauri()) {
        try {
          setRealm(await checkRealm(DEFAULT_REALM_HOST));
        } catch {
          setRealm(null);
        }
      } else {
        setRealm(null);
      }
    } catch (error) {
      setHealth(null);
      setHealthError(errorMessage(error));
    }
  }, [apiUrl]);

  useEffect(() => {
    void refresh(apiUrl);
    const timer = window.setInterval(() => void refresh(apiUrl), 30000);
    return () => window.clearInterval(timer);
  }, [apiUrl, refresh]);

  return { health, healthError, realm, refresh };
}
