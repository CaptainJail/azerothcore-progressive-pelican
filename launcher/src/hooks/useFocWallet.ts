import { useCallback, useEffect, useRef, useState } from "react";
import type { FocWallet } from "../types";
import { economyIconUrl, getFocWallet } from "../api";

/** Saldo FOC de la cuenta para la topbar; se actualiza cada 5 s y al recibir `forja:foc-updated`. */
export function useFocWallet(apiUrl: string, token: string) {
  const [wallet, setWallet] = useState<FocWallet | null>(null);
  const sequenceRef = useRef(0);

  const refresh = useCallback(async () => {
    const sequence = ++sequenceRef.current;
    try {
      const next = await getFocWallet(apiUrl, token);
      if (sequence !== sequenceRef.current) return;
      setWallet({ ...next, iconUrl: economyIconUrl(apiUrl, next.iconUrl) });
    } catch {
      // Si la API no responde se conserva el último saldo conocido.
    }
  }, [apiUrl, token]);

  useEffect(() => {
    sequenceRef.current += 1;
    setWallet(null);
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 5000);
    const onUpdated = () => { void refresh(); };
    window.addEventListener("forja:foc-updated", onUpdated);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("forja:foc-updated", onUpdated);
      sequenceRef.current += 1;
    };
  }, [refresh]);

  return { wallet, refresh };
}
