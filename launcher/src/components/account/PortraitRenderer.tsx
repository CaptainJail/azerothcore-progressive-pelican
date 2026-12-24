import { useEffect, useRef, useState } from "react";
import { AssetManager, type CharacterAppearance as CoreCharacterAppearance, type Viewer } from "@roboto_/wotlk-viewer-core";
import { Character, WowViewer } from "@roboto_/wotlk-viewer-react";
import type { CharacterAppearance } from "../../types";

interface PortraitRendererProps {
  assets: AssetManager;
  appearance: CharacterAppearance;
  onDone: (dataUrl: string) => void;
  onError: (error: unknown) => void;
}

/** Renderiza el personaje fuera de pantalla una sola vez y entrega un retrato WebP transparente. */
export function PortraitRenderer({ assets, appearance, onDone, onError }: PortraitRendererProps) {
  const [loaded, setLoaded] = useState(false);
  const viewerRef = useRef<Viewer | null>(null);
  const finishedRef = useRef(false);
  const doneRef = useRef(onDone);
  const errorRef = useRef(onError);
  doneRef.current = onDone;
  errorRef.current = onError;

  useEffect(() => {
    if (!loaded || !viewerRef.current) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || finishedRef.current) return;
      try {
        const viewer = viewerRef.current;
        if (!viewer) throw new Error("No se inicializó el render del retrato.");
        viewer.timeScale = 0;
        viewer.facing = 0;
        viewer.render(0);
        const dataUrl = viewer.canvas.toDataURL("image/webp", 0.9);
        if (!dataUrl.startsWith("data:image/") || dataUrl.length < 1500) throw new Error("El retrato salió vacío.");
        finishedRef.current = true;
        doneRef.current(dataUrl);
      } catch (captureError) {
        errorRef.current(captureError);
      }
    }, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loaded]);

  const coreAppearance: CoreCharacterAppearance = {
    race: appearance.race,
    gender: appearance.gender as CoreCharacterAppearance["gender"],
    classId: appearance.class,
    skin: appearance.skin,
    face: appearance.face,
    hairStyle: appearance.hairStyle,
    hairColor: appearance.hairColor,
    facialStyle: appearance.facialStyle,
    items: appearance.items.map((item) => ({ slot: item.slot as never, itemEntry: item.itemEntry })),
    sheathed: true,
  };

  return (
    <div className="portrait-render-host" aria-hidden="true">
      <WowViewer background={null} antialias onViewer={(viewer) => { viewerRef.current = viewer; }} className="portrait-render-canvas">
        <Character
          assets={assets}
          appearance={coreAppearance}
          onLoadStart={() => setLoaded(false)}
          onLoad={() => setLoaded(true)}
          onError={(error) => errorRef.current(error)}
        />
      </WowViewer>
    </div>
  );
}
