import { useEffect, useState } from "react";
import { Box, LoaderCircle, Rotate3D } from "lucide-react";
import { AssetManager, HttpDataSource } from "@roboto_/wotlk-viewer-core";
import { Creature, Item, WowViewer } from "@roboto_/wotlk-viewer-react";
import type { ShopItem, ViewerStatus } from "../../types";
import { getViewerStatus, prepareViewer } from "../../api";
import { errorMessage } from "../../utils/format";
import { Button } from "../ui/Button";
import { ErrorBoundary } from "../ui/ErrorBoundary";

interface ModelPreviewProps {
  item: ShopItem;
  gamePath: string;
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    // El visor de WotLK usa shaders GLSL ES 3.0; WebGL1 no es suficiente.
    const context = canvas.getContext("webgl2");
    if (!context) return false;
    const extension = (context as WebGLRenderingContext).getExtension("WEBGL_lose_context");
    extension?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Vista previa 3D local usando los MPQ del cliente instalado; si no hay modelo, cae al icono. */
export function ModelPreview({ item, gamePath }: ModelPreviewProps) {
  const displayId = item.kind === "mount" ? item.previewDisplayId ?? undefined : undefined;
  const renderable = item.kind === "mount" ? Boolean(displayId) : item.kind === "item_mail";
  const [viewerStatus, setViewerStatus] = useState<ViewerStatus | null>(null);
  const [assets, setAssets] = useState<AssetManager | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [requested, setRequested] = useState(false);
  const [webglAvailable] = useState(isWebGLAvailable);

  useEffect(() => {
    setRequested(false);
  }, [item.sku]);

  useEffect(() => {
    setAssets(null);
    setPreviewError(null);
    setModelError(null);
    setModelLoading(false);
    setViewerStatus(null);
    if (!renderable || !gamePath || !requested) return;
    let cancelled = false;
    async function load() {
      try {
        let status = await getViewerStatus(gamePath);
        if (cancelled) return;
        setViewerStatus(status);
        if (status.state === "missing") {
          status = await prepareViewer(gamePath);
          if (cancelled) return;
          setViewerStatus(status);
        }
        let attempts = 0;
        while (!cancelled && status.state === "preparing" && attempts < 360) {
          await sleep(2500);
          if (cancelled) return;
          status = await getViewerStatus(gamePath);
          setViewerStatus(status);
          attempts += 1;
        }
        if (cancelled) return;
        if (status.state === "ready" && status.baseUrl) {
          setAssets(new AssetManager(new HttpDataSource(`${status.baseUrl}/data`)));
        } else if (status.state === "error" || status.state === "unavailable") {
          setPreviewError(status.message || "La vista previa 3D no está disponible.");
        } else if (status.state === "preparing") {
          setPreviewError("La preparación de modelos 3D sigue en curso. Vuelve a abrir este artículo en unos minutos.");
        }
      } catch (error) {
        if (!cancelled) setPreviewError(errorMessage(error));
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [gamePath, item.kind, item.refId, renderable, requested]);

  if (!renderable) {
    return (
      <div className="model-preview-fallback">
        <Box size={18} aria-hidden="true" />
        <span>{item.kind === "mount" ? "Esta montura aún no tiene un modelo 3D asociado." : "Vista 3D no disponible para artículos sin modelo."}</span>
      </div>
    );
  }

  if (!webglAvailable) {
    return (
      <div className="model-preview-fallback model-preview-error">
        <Box size={18} aria-hidden="true" />
        <span>La vista previa 3D no está disponible en este entorno porque WebGL2 está desactivado o no es compatible. La tienda y las compras siguen funcionando.</span>
      </div>
    );
  }

  if (!requested) {
    return (
      <div className="model-preview-cta">
        <div className="model-preview-cta-copy">
          <span className="model-preview-cta-icon"><Rotate3D size={20} aria-hidden="true" /></span>
          <div>
            <strong>Vista previa 3D local</strong>
            <small>Se carga bajo demanda con los archivos de tu cliente; puede consumir GPU y tardar unos segundos.</small>
          </div>
        </div>
        <Button variant="quiet" icon={<Rotate3D size={16} aria-hidden="true" />} onClick={() => setRequested(true)}>Ver modelo 3D</Button>
      </div>
    );
  }

  if (previewError) {
    return (
      <div className="model-preview-fallback model-preview-error">
        <Box size={18} aria-hidden="true" />
        <span>{previewError}</span>
      </div>
    );
  }

  if (!assets) {
    return (
      <div className="model-preview model-preview-loading">
        <LoaderCircle size={20} className="spin" aria-hidden="true" />
        <span>{viewerStatus?.message || "Preparando vista previa 3D con los archivos de tu cliente…"}</span>
      </div>
    );
  }

  if (modelError) {
    return (
      <div className="model-preview-fallback model-preview-error">
        <Box size={18} aria-hidden="true" />
        <span>{modelError}</span>
      </div>
    );
  }

  return (
    <ErrorBoundary fallback={
      <div className="model-preview-fallback model-preview-error">
        <Box size={18} aria-hidden="true" />
        <span>No se pudo iniciar el render WebGL de la vista previa 3D. La tienda y las compras siguen funcionando.</span>
      </div>
    }>
    <div className="model-preview">
      <WowViewer background={0x08101c} antialias className="model-preview-canvas">
        {item.kind === "mount" && displayId ? (
          <Creature
            key={`mount-${displayId}`}
            assets={assets}
            displayId={displayId}
            onLoadStart={() => setModelLoading(true)}
            onLoad={() => setModelLoading(false)}
            onError={(error) => { console.error("[ForjaViewer] mount preview error", error); setModelLoading(false); setModelError("El modelo 3D no se pudo cargar desde el cliente."); }}
          />
        ) : (
          <Item
            key={`item-${item.refId}`}
            assets={assets}
            item={{ itemEntry: item.refId }}
            onLoadStart={() => setModelLoading(true)}
            onLoad={() => setModelLoading(false)}
            onError={(error) => { console.error("[ForjaViewer] item preview error", error); setModelLoading(false); setModelError("Este artículo no tiene un modelo 3D renderizable."); }}
          />
        )}
      </WowViewer>
      {modelLoading && <div className="model-preview-overlay"><LoaderCircle size={18} className="spin" aria-hidden="true" /><span>Cargando modelo…</span></div>}
      <div className="model-preview-hint"><Rotate3D size={13} aria-hidden="true" /><span>Arrastra para girar · rueda para acercar</span></div>
    </div>
    </ErrorBoundary>
  );
}
