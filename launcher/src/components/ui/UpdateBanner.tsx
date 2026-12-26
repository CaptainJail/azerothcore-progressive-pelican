import { AlertTriangle, Download, RefreshCw, X } from "lucide-react";
import { BRANDING } from "../../branding";
import type { LauncherUpdaterState } from "../../hooks/useLauncherUpdater";

interface UpdateBannerProps extends LauncherUpdaterState {
  onInstall: () => void;
  onDismiss: () => void;
  onRetry: () => void;
}

/** Aviso discreto de actualización firmada del launcher. */
export function UpdateBanner({ available, installing, version, notes, progress, error, onInstall, onDismiss, onRetry }: UpdateBannerProps) {
  if (!available && !installing && !error) return null;
  return (
    <div className={`update-banner${error ? " error" : ""}`} role="status" aria-live="polite">
      <span className="update-banner-icon">{error ? <AlertTriangle size={18} aria-hidden="true" /> : <Download size={18} aria-hidden="true" />}</span>
      <div className="update-banner-copy">
        <strong>{installing ? `Instalando ${BRANDING.appName} ${version ?? ""}…` : error ? "No se pudo instalar la actualización" : `Nueva versión ${version ?? ""} disponible`}</strong>
        {error ? <small>{error}</small> : installing ? <small>{progress > 0 ? `${progress}% descargado` : "Preparando descarga…"}</small> : notes ? <small>{notes.slice(0, 180)}</small> : <small>La actualización es firmada y se aplica al reiniciar el launcher.</small>}
        {installing && <div className="update-banner-track"><div style={{ width: `${progress}%` }} /></div>}
      </div>
      {!installing && (
        <div className="update-banner-actions">
          {error ? (
            <button type="button" className="btn btn-quiet" onClick={onRetry}><RefreshCw size={14} aria-hidden="true" /> Reintentar</button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onInstall}><Download size={14} aria-hidden="true" /> Actualizar ahora</button>
          )}
          <button type="button" className="icon-button" onClick={onDismiss} aria-label="Cerrar aviso de actualización" title="Más tarde"><X size={16} aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}
