import { useState } from "react";
import type { AssetManager, Viewer } from "@roboto_/wotlk-viewer-core";
import { Creature, WowViewer } from "@roboto_/wotlk-viewer-react";
import { useViewerCaptureQueue } from "../../hooks/useViewerCaptureQueue";
import type { MountThumbJob } from "../../utils/mountThumbs";
import { captureFramedImage, hasVisiblePixels, webgl2Available } from "../../utils/viewerCapture";

interface MountThumbStudioProps {
  jobs: MountThumbJob[];
  assets: AssetManager;
}

// El modelo se asienta antes de capturar y se reintenta si el primer frame sale vacío.
const SETTLE_MS = 700;

/** Encuadra la montura en 3/4 con autoencuadre por píxeles y devuelve un PNG transparente. */
export function captureMountThumbnail(viewer: Viewer): Promise<string | null> {
  return captureFramedImage(viewer, {
    frameSeconds: 1.55,
    azimuthDeg: 36,
    elevationDeg: 11,
    minOpaqueRatio: 0.005,
    reframe: { coverage: 0.85, minCoverage: 0.80, maxCoverage: 0.89, centerTolerance: 0.02, edgeScale: 0.78, minScale: 0.7, maxScale: 1.18 },
    acceptBlob: hasVisiblePixels,
  });
}

/**
 * Renderiza de a una montura con un único WebGL oculto y entrega miniaturas PNG transparentes.
 * Solo procesa los trabajos de la página visible; al cambiar filtros o página se cancela la cola.
 */
export function MountThumbStudio({ jobs, assets }: MountThumbStudioProps) {
  const [supported] = useState(webgl2Available);
  const { current, handleViewer, handleLoad, fail } = useViewerCaptureQueue({
    jobs,
    enabled: supported,
    settleMs: SETTLE_MS,
    capture: captureMountThumbnail,
  });

  if (!supported) return null;

  return (
    <div className="mount-thumb-studio" aria-hidden="true">
      <WowViewer background={null} antialias onViewer={handleViewer}>
        {current ? (
          <Creature
            key={current.key}
            assets={assets}
            displayId={current.displayId}
            autoFrame={false}
            onLoad={() => handleLoad(current.key)}
            onError={(error) => {
              console.warn("[ForjaThumbs] no se pudo cargar la montura", current.displayId, error);
              fail(current.key);
            }}
          />
        ) : null}
      </WowViewer>
    </div>
  );
}
