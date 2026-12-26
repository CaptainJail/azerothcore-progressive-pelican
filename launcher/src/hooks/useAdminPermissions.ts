import { useCallback, useEffect, useState } from "react";
import { getAccountPermissions } from "../api";
import type { AdminPermissions } from "../types";
import { errorMessage } from "../utils/format";

/** Consulta si la cuenta autenticada tiene nivel de administrador del reino. */
export function useAdminPermissions(apiUrl: string, token: string) {
  const [permissions, setPermissions] = useState<AdminPermissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPermissions(await getAccountPermissions(apiUrl, token));
    } catch (loadError) {
      setPermissions(null);
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { permissions, loading, error, refresh };
}
