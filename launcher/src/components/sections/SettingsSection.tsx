import type { Health } from "../../types";
import { SectionIntro } from "../ui/SectionIntro";
import { ApiSettingsCard } from "../settings/ApiSettingsCard";
import { ClientSettingsCard } from "../settings/ClientSettingsCard";
import { ShopThumbsCard } from "../settings/ShopThumbsCard";

interface SettingsSectionProps {
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  onSaveApi: (value: string) => void;
  onRefreshStatus: () => void;
  gamePath: string;
  onChooseFolder: () => void;
  onLogout: () => void;
}

/** Sección de ajustes: conexión con la API y carpeta local del juego. */
export function SettingsSection({ apiUrl, health, healthError, onSaveApi, onRefreshStatus, gamePath, onChooseFolder, onLogout }: SettingsSectionProps) {
  return (
    <div className="section-stack">
      <SectionIntro
        eyebrow="Preferencias"
        title="Ajustes del launcher"
        description="La dirección del servidor determina desde dónde se crean las cuentas y se descargan el juego, los parches y la tienda."
      />
      <div className="two-column-grid settings-grid">
        <ApiSettingsCard apiUrl={apiUrl} health={health} healthError={healthError} onSaveApi={onSaveApi} onRefreshStatus={onRefreshStatus} />
        <ClientSettingsCard gamePath={gamePath} onChooseFolder={onChooseFolder} onLogout={onLogout} />
        <ShopThumbsCard />
      </div>
    </div>
  );
}
