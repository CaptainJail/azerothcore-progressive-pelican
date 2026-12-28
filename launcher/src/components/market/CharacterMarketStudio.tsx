import { useState } from "react";
import { AlertTriangle, LoaderCircle } from "lucide-react";
import type { AssetManager, CharacterAppearance, Viewer } from "@roboto_/wotlk-viewer-core";
import { Character, WowViewer } from "@roboto_/wotlk-viewer-react";
import { useViewerCaptureQueue } from "../../hooks/useViewerCaptureQueue";
import { showCharacterFeet } from "../../utils/characterAppearance";
import { captureFramedImage, webgl2Available } from "../../utils/viewerCapture";

export interface CharacterPortraitJob {
  key: string;
  appearance: CharacterAppearance;
}

interface CharacterMarketStudioProps {
  jobs: CharacterPortraitJob[];
  assets: AssetManager;
}

// Mismo tamaño que el host oculto: el PNG sale cuadrado y transparente para las tarjetas.
const SETTLE_MS = 800;

/** Retrato transparente del personaje en pose de reposo y vista 3/4 frontal. */
export function captureCharacterPortrait(viewer: Viewer): Promise<string | null> {
  return captureFramedImage(viewer, {
    frameSeconds: 1.35,
    azimuthDeg: 26,
    elevationDeg: 6,
    facing: 0,
    minOpaqueRatio: 0.003,
    reframe: { coverage: 0.9, minCoverage: 0.85, maxCoverage: 0.94, centerTolerance: 0.025, edgeScale: 0.8, minScale: 0.72, maxScale: 1.16 },
  });
}

/**
 * Genera los retratos de las publicaciones de a uno con un único WebGL oculto.
 * Solo procesa las publicaciones visibles y reutiliza la caché local por personaje, equipo y cliente.
 */
export function CharacterMarketStudio({ jobs, assets }: CharacterMarketStudioProps) {
  const [supported] = useState(webgl2Available);
  const { current, handleViewer, handleLoad, fail } = useViewerCaptureQueue({
    jobs,
    enabled: supported,
    settleMs: SETTLE_MS,
    capture: captureCharacterPortrait,
  });

  if (!supported) return null;

  return (
    <div className="cm-studio" aria-hidden="true">
      <WowViewer background={null} antialias onViewer={handleViewer}>
        {current ? (
          <Character
            key={current.key}
            assets={assets}
            appearance={current.appearance}
            autoFrame={false}
            onLoad={(instance) => {
              showCharacterFeet(instance);
              handleLoad(current.key);
            }}
            onError={(error) => {
              console.warn("[ForjaThumbs] no se pudo cargar el personaje de la publicación", error);
              fail(current.key);
            }}
          />
        ) : null}
      </WowViewer>
    </div>
  );
}

interface CharacterViewer3DProps {
  appearance: CharacterAppearance;
  assets: AssetManager;
}

/** Modelo 3D interactivo del personaje para la ficha de la publicación. */
export function CharacterViewer3D({ appearance, assets }: CharacterViewer3DProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const key = JSON.stringify(appearance);
  return (
    <div className="cm-viewer">
      <WowViewer background={0x08101c} antialias className="cm-viewer-canvas">
        <Character
          key={key}
          assets={assets}
          appearance={appearance}
          onLoadStart={() => setStatus("loading")}
          onLoad={(instance) => {
            showCharacterFeet(instance);
            setStatus("ready");
          }}
          onError={(error) => {
            console.error("[ForjaViewer] error al cargar el personaje de la publicación", error);
            setStatus("error");
          }}
        />
      </WowViewer>
      {status === "loading" && (
        <div className="model-preview-overlay"><LoaderCircle size={18} className="spin" aria-hidden="true" /><span>Cargando modelo.</span></div>
      )}
      {status === "error" && (
        <div className="cm-viewer-error" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>No se pudo cargar el modelo 3D con tu cliente. El equipo y los datos siguen disponibles.</span>
        </div>
      )}
    </div>
  );
}
