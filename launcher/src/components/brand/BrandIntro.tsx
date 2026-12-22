import { Download, RefreshCw, Sparkles, Swords, UserPlus } from "lucide-react";
import { BRANDING } from "../../branding";
import type { Health, RealmStatus } from "../../types";
import { SERVER_NAME } from "../../constants";
import { BrandLogo } from "../BrandLogo";
import { StatusBadge, type StatusState } from "../ui/StatusBadge";

interface BrandIntroProps {
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  onCheckApi: () => void;
}

function realmState(value: boolean | undefined): StatusState {
  if (value === true) return "online";
  if (value === false) return "offline";
  return "unknown";
}

/** Columna visual de bienvenida en la pantalla de acceso. */
export function BrandIntro({ apiUrl, health, healthError, realm, onCheckApi }: BrandIntroProps) {
  const apiState: StatusState = healthError ? "offline" : health ? "online" : "pending";
  return (
    <section className="auth-brand" aria-label={`${SERVER_NAME}: presentación`}>
      <div className="brand-aurora" aria-hidden="true" />
      <div className="brand-topline">
        <BrandLogo className="brand-crest" />
        <div>
          <p className="eyebrow">{BRANDING.eyebrow}</p>
          <p className="brand-name">{SERVER_NAME}</p>
        </div>
        <span className="brand-edition">WotLK · 3.3.5a</span>
      </div>

      <div className="brand-copy">
        <p className="brand-kicker"><Sparkles size={14} aria-hidden="true" /> {BRANDING.headline.kicker}</p>
        <h1>
          {BRANDING.headline.line1}
          <span>{BRANDING.headline.line2}</span>
          <em>{BRANDING.headline.accent}</em>
        </h1>
        <p className="brand-lead">{BRANDING.tagline}</p>
        <div className="brand-actions">
          <span><UserPlus size={17} aria-hidden="true" /> Crea tu cuenta del servidor</span>
          <span><Swords size={17} aria-hidden="true" /> Entra con las credenciales del juego</span>
          <span><Download size={17} aria-hidden="true" /> Descarga el cliente o actualízalo</span>
        </div>
      </div>

      <div className="brand-status" aria-label="Estado del reino">
        <button type="button" className="status-refresh" onClick={onCheckApi} title="Volver a comprobar la conexión" aria-label="Volver a comprobar la conexión">
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <StatusBadge state={apiState} label="API del launcher" detail={health?.version ? `v${health.version}` : healthError ? "Sin conexión" : "Comprobando"} />
        <StatusBadge state={realmState(realm?.auth)} label="Autenticación" detail={realm ? "Puerto 3724" : "Solo app"} />
        <StatusBadge state={realmState(realm?.world)} label="Mundo" detail={realm ? "Puerto 8085" : "Solo app"} />
        <span className="api-url" title={apiUrl}>{apiUrl.replace(/^https?:\/\//, "")}</span>
      </div>
    </section>
  );
}
