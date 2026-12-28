import { useEffect, useState, type FormEvent } from "react";
import { Check, RefreshCw, Server } from "lucide-react";
import type { Health } from "../../types";
import { normalizeBaseUrl } from "../../api";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { FormField } from "../ui/FormField";
import { StatusBadge } from "../ui/StatusBadge";

interface ApiSettingsCardProps {
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  onSaveApi: (value: string) => void;
  onRefreshStatus: () => void;
}

/** Tarjeta de configuración de la URL de la API del reino. */
export function ApiSettingsCard({ apiUrl, health, healthError, onSaveApi, onRefreshStatus }: ApiSettingsCardProps) {
  const [draft, setDraft] = useState(apiUrl);
  useEffect(() => setDraft(apiUrl), [apiUrl]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSaveApi(normalizeBaseUrl(draft));
  }

  return (
    <Panel className="api-settings-card">
      <div className="panel-heading">
        <h3>Conexión con el servidor</h3>
        <span className="panel-icon"><Server size={19} aria-hidden="true" /></span>
      </div>
      <form className="settings-form" onSubmit={handleSubmit}>
        <FormField
          label="Dirección del servidor"
          hint="Usa una dirección HTTPS válida."
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="https://tu-servidor"
          autoComplete="url"
          inputMode="url"
          icon={<Server size={17} aria-hidden="true" />}
        />
        <div className="panel-actions">
          <Button type="submit" variant="primary" icon={<Check size={16} aria-hidden="true" />}>Guardar y comprobar</Button>
          <Button variant="quiet" icon={<RefreshCw size={16} aria-hidden="true" />} onClick={onRefreshStatus}>Reintentar</Button>
        </div>
      </form>
      <div className="settings-result">
        <StatusBadge state={health?.ok ? "online" : healthError ? "offline" : "pending"} label={health?.ok ? "Servicio conectado" : healthError ? "Servicio sin conexión" : "Comprobando"} detail={health?.ok ? "Conexión segura" : undefined} />
        {healthError && <p className="form-hint form-hint-warn">{healthError}</p>}
        <p className="small-muted">Dirección actual: <span className="inline-code">{apiUrl}</span></p>
      </div>
    </Panel>
  );
}
