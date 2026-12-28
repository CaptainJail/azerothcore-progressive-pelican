import { useCallback, useEffect, useRef, useState } from "react";
import { getGameStatus } from "../api";
import type { GameStatus } from "../types";

/** Comprueba si la carpeta elegida contiene un wow.exe lanzable. */
export function useGameStatus(gamePath: string) {
  const [gameStatus, setGameStatus] = useState<GameStatus | null>(null);
  const requestRef = useRef(0);

  const refreshGameStatus = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!gamePath) {
      setGameStatus(null);
      return;
    }
    try {
      const next = await getGameStatus(gamePath);
      if (requestId === requestRef.current) setGameStatus(next);
    } catch {
      if (requestId === requestRef.current) setGameStatus(null);
    }
  }, [gamePath]);

  useEffect(() => {
    void refreshGameStatus();
    return () => { requestRef.current += 1; };
  }, [refreshGameStatus]);

  return { gameStatus, refreshGameStatus };
}
