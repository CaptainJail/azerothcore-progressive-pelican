import { FolderOpen, HardDrive, LogOut } from "lucide-react";
import { APP_VERSION, SERVER_NAME } from "../../constants";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";

interface ClientSettingsCardProps {
  gamePath: string;
  onChooseFolder: () => void;
  onLogout: () => void;
}

/** Tarjeta de carpeta local del cliente y datos de la aplicación. */
export function ClientSettingsCard({ gamePath, onChooseFolder, onLogout }: ClientSettingsCardProps) {
  return (
    <Panel className="client-settings-card">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Cliente local</p>
          <h3>Carpeta del juego</h3>
        </div>
        <span className="panel-icon"><HardDrive size={19} aria-hidden="true" /></span>
      </div>
      <p className="folder-path">{gamePath || "No hay una carpeta de World of Warcraft seleccionada."}</p>
      <div className="panel-actions">
        <Button variant="primary" icon={<FolderOpen size={16} aria-hidden="true" />} onClick={onChooseFolder}>{gamePath ? "Cambiar carpeta" : "Elegir carpeta"}</Button>
      </div>
      <hr className="divider" />
      <div className="about-block">
        <p className="eyebrow">Acerca de</p>
        <p><strong>{SERVER_NAME} Launcher</strong> <span className="inline-code">v{APP_VERSION}</span></p>
        <p className="small-muted">Tauri 2 + Rust · Interfaz React. La contraseña se envía solo a la API configurada y no se guarda en disco.</p>
      </div>
      <div className="panel-actions">
        <Button variant="quiet" icon={<LogOut size={16} aria-hidden="true" />} onClick={onLogout}>Cerrar sesión</Button>
      </div>
    </Panel>
  );
}
