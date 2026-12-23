import { useCallback, useEffect, useState } from "react";
import { listCharacters } from "../api";
import type { CharacterSummary } from "../types";
import { errorMessage } from "../utils/format";

/** Personajes de la cuenta autenticada. */
export function useCharacters(apiUrl: string, token: string) {
  const [characters, setCharacters] = useState<CharacterSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCharacters(await listCharacters(apiUrl, token));
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => void reload(), 15000);
    return () => window.clearInterval(timer);
  }, [reload]);

  return { characters, loading, error, reload };
}
