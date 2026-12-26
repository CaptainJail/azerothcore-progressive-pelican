import { AlertTriangle, RefreshCw } from "lucide-react";
import type { LocalState, ReleaseManifest } from "../../types";
import type { SyncOperation } from "../../hooks/useGameDistribution";
import { formatBytes } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";

interface PatchesCardProps {
  patches: ReleaseManifest[];
  localState: LocalState | null;
  applicablePatches: ReleaseManifest[];
  loading: boolean;
  error: string | null;
  unavailable?: boolean;
  operation: SyncOperation;
  desktop: boolean;
  onRefresh: () => void;
  onUpdate: () => void;
}

/** Lista de parches publicados y botón para aplicarlos sobre la instalación local. */
export function PatchesCard({ patches, localState, applicablePatches, loading, error, unavailable = false, operation, desktop, onRefresh, onUpdate }: PatchesCardProps) {
  const count = applicablePatches.length;
  const label = count > 0 ? "Aplicar actualizaciones disponibles" : "Buscar actualizaciones";
  return (
    <Panel className="patches-panel">
      <div className="panel-heading">
        <h3>Parches publicados</h3>
        <button type="button" className="icon-button panel-icon-button" onClick={onRefresh} title="Volver a consultar parches" aria-label="Volver a consultar parches" disabled={loading || operation !== null}>
          <RefreshCw size={17} className={loading ? "spin" : ""} aria-hidden="true" />
        </button>
      </div>
      {loading && <div className="inline-state"><RefreshCw size={18} className="spin" aria-hidden="true" /> Consultando parches…</div>}
      {!loading && !error && !unavailable && patches.length === 0 && (
        <p className="small-muted">No hay parches publicados todavía. Cuando el administrador publique una actualización, aparecerá aquí para aplicarla sobre tu instalación.</p>
      )}
      {!loading && unavailable && (
        <p className="small-muted">No se pudieron consultar los parches. Usa «Reintentar» en la tarjeta del cliente.</p>
      )}
      {!loading && !error && !unavailable && patches.length > 0 && (
        <>
          <ul className="patch-list">
            {patches.map((patch) => {
              const ready = localState?.version === patch.baseVersion;
              return (
                <li key={`${patch.version}-${patch.baseVersion ?? "base"}`}>
                  <div className="patch-copy">
                    <strong>Parche {patch.version}</strong>
                    <span>Base {patch.baseVersion ?? "—"} · {patch.files.length} archivos · {formatBytes(patch.files.reduce((sum, file) => sum + file.size, 0))}</span>
                  </div>
                  {ready && <span className="patch-ready">Aplicable ahora</span>}
                </li>
              );
            })}
          </ul>
          <div className="panel-actions">
            <Button variant="primary" loading={operation === "update"} disabled={!desktop || operation !== null || !localState} icon={<RefreshCw size={16} aria-hidden="true" />} onClick={onUpdate}>
              {operation === "update" ? "Aplicando parches…" : label}
            </Button>
            {!localState && <span className="small-muted">Instala primero el juego completo para poder aplicar parches.</span>}
            {localState && count === 0 && <span className="small-muted">Tu versión instalada es {localState.version}; no hay parches encadenados desde ella.</span>}
          </div>
        </>
      )}
    </Panel>
  );
}
