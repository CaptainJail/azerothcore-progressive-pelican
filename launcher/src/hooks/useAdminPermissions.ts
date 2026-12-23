import { useCallback, useEffect, useState } from "react";
import { getAccountPermissions } from "../api";
import type { AdminPermissions } from "../types";

/** Consulta si la cuenta autenticada tiene nivel de administrador del reino. */
export function useAdminPermissions(apiUrl: string, token: string) {
  const [permissions, setPermissions] = useState<AdminPermissions | null>(null);

  const refresh = useCallback(async () => {
    try {
      setPermissions(await getAccountPermissions(apiUrl, token));
    } catch {
      setPermissions(null);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { permissions, refresh };
}
