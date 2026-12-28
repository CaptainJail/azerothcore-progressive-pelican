import type { Section } from "../../types";
import { useGameDistribution } from "../../hooks/useGameDistribution";
import { Button } from "../ui/Button";
import { SectionIntro } from "../ui/SectionIntro";
import { InstallFolderCard } from "../game/InstallFolderCard";
import { GameReleaseCard } from "../game/GameReleaseCard";
import { DownloadProgressPanel } from "../game/DownloadProgressPanel";
import { PatchesCard } from "../game/PatchesCard";

interface GameSectionProps {
  gamePath: string;
  apiUrl: string;
  onChooseFolder: () => void;
  onNavigate: (section: Section) => void;
  onGameChanged?: () => void;
}

/** Sección de juego y parches: orquesta las tarjetas de descarga y actualización. */
export function GameSection({ gamePath, apiUrl, onChooseFolder, onNavigate, onGameChanged }: GameSectionProps) {
  // La distribución se consulta solo al abrir Juego y parches (antes se hacía en toda la sesión).
  const distribution = useGameDistribution(apiUrl, gamePath);
  const { latest, patches, localState, loading, error, localStateError, operation, progress, notice, operationError, desktop, totalGameBytes, applicablePatches, refresh, install, update, cancel } = distribution;

  return (
    <div className="section-stack">
      <SectionIntro
        eyebrow="Cliente de juego"
        title="Juego y parches"
        description="Descarga el cliente completo desde el servidor del reino o actualiza solo lo que cambie. El launcher comprueba la integridad de cada archivo, omite los que ya están correctos y guarda una copia de seguridad para poder volver atrás."
      />
      <div className="two-column-grid distribution-grid">
        <InstallFolderCard
          gamePath={gamePath}
          localState={localState}
          latest={latest}
          desktop={desktop}
          operation={operation}
          notice={notice}
          operationError={operationError}
          localStateError={localStateError}
          onChooseFolder={onChooseFolder}
          onNavigate={onNavigate}
        />
        <GameReleaseCard
          latest={latest}
          loading={loading}
          error={error}
          totalGameBytes={totalGameBytes}
          gamePath={gamePath}
          operation={operation}
          desktop={desktop}
          onInstall={() => void install().finally(() => onGameChanged?.())}
          onRetry={() => void refresh()}
        />
      </div>
      {(operation || progress) && (
        <div className="distribution-progress-wrap">
          <DownloadProgressPanel progress={progress} operation={operation} />
          {operation && (
            <Button variant="quiet" className="distribution-cancel" onClick={() => void cancel()}>Cancelar operación</Button>
          )}
        </div>
      )}
      <PatchesCard
        patches={patches}
        localState={localState}
        applicablePatches={applicablePatches}
        loading={loading}
        error={error}
        unavailable={Boolean(error)}
        operation={operation}
        desktop={desktop}
        onRefresh={() => void refresh()}
        onUpdate={() => void update().finally(() => onGameChanged?.())}
      />
    </div>
  );
}
