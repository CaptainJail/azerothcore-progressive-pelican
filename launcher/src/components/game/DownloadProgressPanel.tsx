import type { DistributionProgress } from "../../types";
import type { SyncOperation } from "../../hooks/useGameDistribution";
import { formatBytes, formatEta, formatPercent, formatSpeed } from "../../utils/format";
import { Panel } from "../ui/Panel";

interface DownloadProgressPanelProps {
  progress: DistributionProgress | null;
  operation: SyncOperation;
}

/** Panel de progreso para descarga del juego, parches o verificación. */
export function DownloadProgressPanel({ progress, operation }: DownloadProgressPanelProps) {
  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));
  const title = operation === "install"
    ? "Instalando el juego completo"
    : operation === "update"
      ? "Aplicando parches"
      : progress?.phase === "done"
        ? "Operación completada"
        : "Progreso";
  return (
    <Panel className="progress-panel" aria-live="polite">
      <div className="progress-heading">
        <h3>{title}</h3>
        <span className="progress-percent">{formatPercent(percent)}</span>
      </div>
      <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-label="Progreso de la descarga">
        <div className={`progress-fill${progress?.phase === "error" ? " error" : ""}`} style={{ width: `${percent}%` }} />
      </div>
      <p className="progress-message">{progress?.message || "Preparando la descarga…"}</p>
      {progress && progress.fileTotal > 0 && (
        <p className="small-muted">
          Archivo {Math.min(progress.fileIndex, progress.fileTotal)} de {progress.fileTotal} · {formatBytes(progress.bytesDone)} de {formatBytes(progress.totalBytes)}
        </p>
      )}
      {progress && progress.phase === "downloading" && (formatSpeed(progress.bytesPerSecond) || formatEta(progress.etaSeconds)) && (
        <p className="small-muted">
          {formatSpeed(progress.bytesPerSecond)}{formatSpeed(progress.bytesPerSecond) && formatEta(progress.etaSeconds) ? " · " : ""}
          {formatEta(progress.etaSeconds) ? `Tiempo restante: ${formatEta(progress.etaSeconds)}` : ""}
        </p>
      )}
    </Panel>
  );
}
