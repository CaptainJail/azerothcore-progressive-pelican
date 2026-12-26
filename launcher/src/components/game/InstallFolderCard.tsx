import { Check, AlertTriangle, FolderOpen, Settings } from "lucide-react";
import type { LocalState, ReleaseManifest, Section } from "../../types";
import type { SyncOperation } from "../../hooks/useGameDistribution";
import { folderNameFromPath } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { StatusBadge } from "../ui/StatusBadge";

interface InstallFolderCardProps {
  gamePath: string;
  localState: LocalState | null;
  latest: ReleaseManifest | null;
  desktop: boolean;
  operation: SyncOperation;
  notice: string | null;
  operationError: string | null;
  localStateError?: string | null;
  onChooseFolder: () => void;
  onNavigate: (section: Section) => void;
}

/** Tarjeta de carpeta de instalación y estado local del cliente. */
export function InstallFolderCard({ gamePath, localState, latest, desktop, operation, notice, operationError, localStateError, onChooseFolder, onNavigate }: InstallFolderCardProps) {
  const folderName = folderNameFromPath(gamePath);
  return (
    <Panel className="client-card install-folder-card">
      <div className="panel-heading">
        <h3>{folderName || "Sin carpeta seleccionada"}</h3>
        <span className="panel-icon"><FolderOpen size={19} aria-hidden="true" /></span>
      </div>
      <p className="folder-path">{gamePath || "Elige una carpeta vacía o la carpeta donde ya tengas tu World of Warcraft 3.3.5a."}</p>
      <div className="install-status">
        {localState ? (
          <StatusBadge state="online" label="Instalado" detail={`versión ${localState.version}`} />
        ) : (
          <StatusBadge state="unknown" label={gamePath ? "Sin instalar" : "Sin configurar"} detail={gamePath ? "Instala el juego completo" : "Elige una carpeta"} />
        )}
        {latest && <span className="small-muted">Juego base más reciente: <strong>{latest.version}</strong></span>}
      </div>
      <div className="panel-actions">
        <Button variant="quiet" icon={<FolderOpen size={16} aria-hidden="true" />} onClick={onChooseFolder} disabled={operation !== null}>
          {gamePath ? "Cambiar carpeta" : "Elegir carpeta"}
        </Button>
        <Button variant="quiet" icon={<Settings size={16} aria-hidden="true" />} onClick={() => onNavigate("settings")}>Ajustes</Button>
      </div>
      {notice && (
        <div className="form-notice" role="status">
          <Check size={17} aria-hidden="true" /><span>{notice}</span>
        </div>
      )}
      {localStateError && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /><span>No se pudo comprobar la instalación local: {localStateError}</span>
        </div>
      )}
      {operationError && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /><span>{operationError}</span>
        </div>
      )}
      {!desktop && <p className="form-hint form-hint-warn">La descarga y la instalación solo están disponibles en la aplicación de escritorio. Esta vista es de previsualización.</p>}
    </Panel>
  );
}
