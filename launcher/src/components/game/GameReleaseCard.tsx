import { AlertTriangle, Download, HardDrive, LoaderCircle } from "lucide-react";
import type { ReleaseManifest } from "../../types";
import type { SyncOperation } from "../../hooks/useGameDistribution";
import { formatBytes } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";

interface GameReleaseCardProps {
  latest: ReleaseManifest | null;
  loading: boolean;
  error: string | null;
  totalGameBytes: number;
  gamePath: string;
  operation: SyncOperation;
  desktop: boolean;
  onInstall: () => void;
  onRetry: () => void;
}

/** Tarjeta del juego completo publicado en el servidor. */
export function GameReleaseCard({ latest, loading, error, totalGameBytes, gamePath, operation, desktop, onInstall, onRetry }: GameReleaseCardProps) {
  const installDisabled = !desktop || operation !== null || !latest || !gamePath;
  return (
    <Panel className="release-card">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Juego completo</p>
          <h3>{latest ? `Versión ${latest.version}` : "Cliente del reino"}</h3>
        </div>
        <span className="panel-icon"><HardDrive size={19} aria-hidden="true" /></span>
      </div>
      {loading && <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Consultando releases en el servidor…</div>}
      {!loading && error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" />
          <span>{error} <button type="button" className="inline-retry" onClick={onRetry}>Reintentar</button></span>
        </div>
      )}
      {!loading && !error && !latest && (
        <div className="release-empty">
          <div className="empty-glyph"><Download size={28} aria-hidden="true" /></div>
          <div>
            <strong>Todavía no hay juego publicado</strong>
            <p>Cuando un administrador publique el cliente en la VPS aparecerá aquí la versión, su tamaño y el botón para instalar el juego completo.</p>
          </div>
        </div>
      )}
      {!loading && latest && (
        <>
          <div className="release-facts">
            <span><Download size={15} aria-hidden="true" /> {latest.files.length} archivos</span>
            <span><HardDrive size={15} aria-hidden="true" /> {formatBytes(totalGameBytes)}</span>
            {latest.createdAt && <span className="release-version-pill">release {latest.version}</span>}
          </div>
          {latest.notes && <p className="release-notes">{latest.notes}</p>}
          <p className="small-muted">Se descarga en esta carpeta y se verifica archivo por archivo. Si ya tienes el cliente, los archivos idénticos se dan por buenos sin volver a bajarlos.</p>
          <Button variant="primary" block loading={operation === "install"} disabled={installDisabled} icon={<Download size={17} aria-hidden="true" />} onClick={onInstall} className="install-button">
            {operation === "install" ? "Instalando juego…" : "Instalar / reparar juego"}
          </Button>
          {!gamePath && <p className="form-hint">Elige primero la carpeta de instalación en el panel izquierdo.</p>}
        </>
      )}
    </Panel>
  );
}
