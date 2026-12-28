import { useCallback, useEffect, useRef, useState } from "react";
import { getAccountPermissions } from "../api";
import type { AdminPermissions } from "../types";
import { errorMessage } from "../utils/format";

/** Consulta si la cuenta autenticada tiene nivel de administrador del reino. */
export function useAdminPermissions(apiUrl: string, token: string) {
  const [permissions, setPermissions] = useState<AdminPermissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await getAccountPermissions(apiUrl, token);
      if (requestId === requestRef.current) setPermissions(next);
    } catch (loadError) {
      // Un fallo transitorio no debe quitar el acceso de administrador ya conocido.
      if (requestId === requestRef.current) setError(errorMessage(loadError));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    void refresh();
    return () => { requestRef.current += 1; };
  }, [refresh]);

  return { permissions, loading, error, refresh };
}
