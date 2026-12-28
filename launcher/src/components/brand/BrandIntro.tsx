import { useState } from "react";
import { Download, RefreshCw, Sparkles, Swords, UserPlus } from "lucide-react";
import { BRANDING } from "../../branding";
import type { Health, RealmStatus } from "../../types";
import { SERVER_NAME } from "../../constants";
import { BrandLogo } from "../BrandLogo";
import { StatusBadge, type StatusState } from "../ui/StatusBadge";

interface BrandIntroProps {
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  onCheckApi: () => Promise<void> | void;
}

function realmState(value: boolean | undefined): StatusState {
  if (value === true) return "online";
  if (value === false) return "offline";
  return "unknown";
}

function realmDetail(state: StatusState): string {
  if (state === "online") return "En línea";
  if (state === "offline") return "Sin conexión";
  return "Comprobando";
}

/** Columna visual de bienvenida en la pantalla de acceso. */
export function BrandIntro({ health, healthError, realm, onCheckApi }: BrandIntroProps) {
  const [checking, setChecking] = useState(false);
  const apiState: StatusState = healthError ? "offline" : health ? "online" : "pending";
  const authState = realmState(realm?.auth);
  const worldState = realmState(realm?.world);
  const apiDetail = healthError ? "Sin conexión" : health?.ok ? "En línea" : health ? "Sin conexión" : "Comprobando";

  async function handleCheck() {
    if (checking) return;
    setChecking(true);
    try {
      await onCheckApi();
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="auth-brand" aria-label={`${SERVER_NAME}: presentación`}>
      <div className="brand-topline">
        <BrandLogo className="brand-crest" />
        <div className="brand-id">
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
        <ul className="brand-actions" aria-label="Qué puedes hacer en el launcher">
          <li><UserPlus size={17} aria-hidden="true" /> Crea tu cuenta del servidor</li>
          <li><Swords size={17} aria-hidden="true" /> Entra con las credenciales del juego</li>
          <li><Download size={17} aria-hidden="true" /> Descarga el cliente o actualízalo</li>
        </ul>
      </div>

      <div className="brand-status" aria-label="Estado del reino">
        <button
          type="button"
          className="status-refresh"
          onClick={() => void handleCheck()}
          title="Volver a comprobar la conexión"
          aria-label={checking ? "Comprobando conexión" : "Volver a comprobar la conexión"}
          disabled={checking}
        >
          <RefreshCw size={15} aria-hidden="true" className={checking ? "spin" : ""} />
        </button>
        <StatusBadge state={apiState} label="Servicio del launcher" detail={apiDetail} />
        <StatusBadge state={authState} label="Autenticación" detail={realmDetail(authState)} />
        <StatusBadge state={worldState} label="Mundo" detail={realmDetail(worldState)} />
      </div>
    </section>
  );
}
