import { useCallback, useEffect, useState } from "react";
import { getGameStatus } from "../api";
import type { GameStatus } from "../types";

/** Comprueba si la carpeta elegida contiene un wow.exe lanzable. */
export function useGameStatus(gamePath: string) {
  const [gameStatus, setGameStatus] = useState<GameStatus | null>(null);

  const refreshGameStatus = useCallback(async () => {
    if (!gamePath) {
      setGameStatus(null);
      return;
    }
    try {
      setGameStatus(await getGameStatus(gamePath));
    } catch {
      setGameStatus(null);
    }
  }, [gamePath]);

  useEffect(() => {
    void refreshGameStatus();
  }, [refreshGameStatus]);

  return { gameStatus, refreshGameStatus };
}
