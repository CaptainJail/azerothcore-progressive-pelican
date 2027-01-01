import { useCallback, useEffect, useState } from "react";
import { Image, RefreshCw, Trash2 } from "lucide-react";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { clearMountThumbs, getMountThumbStats, type ThumbStats } from "../../utils/mountThumbs";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Tarjeta de ajustes para revisar y vaciar la caché de miniaturas 3D de monturas. */
export function ShopThumbsCard() {
  const [stats, setStats] = useState<ThumbStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStats(await getMountThumbStats());
      setMessage(null);
    } catch (error) {
      console.warn("[ForjaThumbs] no se pudo consultar la caché de miniaturas", error);
      setMessage("No se pudo consultar la caché de miniaturas. Inténtalo de nuevo.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleClear() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const freed = await clearMountThumbs();
      setMessage(`Caché vaciada: ${formatBytes(freed)} liberados.`);
      await refresh();
    } catch (error) {
      console.warn("[ForjaThumbs] no se pudo vaciar la caché de miniaturas", error);
      setMessage("No se pudo vaciar la caché de miniaturas. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="shop-thumbs-card">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Miniaturas 3D</p>
          <h3>Caché de monturas</h3>
        </div>
        <span className="panel-icon"><Image size={19} aria-hidden="true" /></span>
      </div>
      <p className="small-muted">
        Las miniaturas se generan bajo demanda con tu cliente y se guardan en este equipo. Las más antiguas se borran al superar{" "}
        {stats && stats.maxBytes > 0 ? formatBytes(stats.maxBytes) : "150 MB"} o {stats?.maxEntries || 500} imágenes.
      </p>
      <p className="folder-path">{stats ? `${stats.count} miniaturas · ${formatBytes(stats.bytes)} usados` : "Midiendo caché…"}</p>
      <div className="panel-actions">
        <Button variant="quiet" icon={<RefreshCw size={16} aria-hidden="true" />} onClick={() => void refresh()} disabled={busy}>Actualizar</Button>
        <Button variant="quiet" icon={<Trash2 size={16} aria-hidden="true" />} loading={busy} onClick={() => void handleClear()}>Vaciar caché</Button>
      </div>
      {message && <p className="small-muted">{message}</p>}
    </Panel>
  );
}
