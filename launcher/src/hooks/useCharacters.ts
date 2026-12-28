import { useCallback, useEffect, useRef, useState } from "react";
import { listCharacters } from "../api";
import type { CharacterSummary } from "../types";
import { errorMessage } from "../utils/format";

/** Personajes de la cuenta autenticada. */
export function useCharacters(apiUrl: string, token: string) {
  const [characters, setCharacters] = useState<CharacterSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedRef = useRef(false);
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!loadedRef.current) setLoading(true);
    setError(null);
    try {
      const next = await listCharacters(apiUrl, token);
      if (requestId !== requestRef.current) return;
      setCharacters(next);
      loadedRef.current = true;
    } catch (requestError) {
      if (requestId !== requestRef.current) return;
      setError(errorMessage(requestError));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    loadedRef.current = false;
    setCharacters(null);
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 15000);
    return () => {
      requestRef.current += 1;
      window.clearInterval(timer);
    };
  }, [reload]);

  return { characters, loading: loading && characters === null, error, reload };
}
