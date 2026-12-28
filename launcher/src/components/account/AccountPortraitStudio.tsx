import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetManager, CharacterAppearance, Viewer } from "@roboto_/wotlk-viewer-core";
import { Character, WowViewer } from "@roboto_/wotlk-viewer-react";
import { showCharacterFeet } from "../../utils/characterAppearance";

export interface AccountPortraitJob {
  guid: number;
  appearance: CharacterAppearance;
}

interface AccountPortraitStudioProps {
  jobs: AccountPortraitJob[];
  assets: AssetManager;
  onDone: (guid: number, dataUrl: string) => void;
  onFail: (guid: number) => void;
}

const SETTLE_MS = 900;

function webgl2Available(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");
    if (!context) return false;
    const extension = (context as WebGLRenderingContext).getExtension("WEBGL_lose_context");
    extension?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * Genera de a un retrato de personaje con un único WebGL oculto y el mismo encuadre que el
 * retrato de la topbar. La caché (`portraitCache`) es compartida con `useCharacterPortrait`.
 */
export function AccountPortraitStudio({ jobs, assets, onDone, onFail }: AccountPortraitStudioProps) {
  const [supported] = useState(webgl2Available);
  const [viewerReady, setViewerReady] = useState(false);
  const [current, setCurrent] = useState<AccountPortraitJob | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const pendingRef = useRef<{ guid: number; resolve: (value: string | null) => void } | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const doneRef = useRef(onDone);
  const failRef = useRef(onFail);
  doneRef.current = onDone;
  failRef.current = onFail;

  const finish = useCallback((guid: number, dataUrl: string | null) => {
    const pending = pendingRef.current;
    if (!pending || pending.guid !== guid) return;
    pendingRef.current = null;
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    pending.resolve(dataUrl);
  }, []);

  const handleViewer = useCallback((viewer: Viewer) => {
    viewer.stop();
    viewer.renderer.setPixelRatio(1);
    viewer.resize();
    viewerRef.current = viewer;
    setViewerReady(true);
  }, []);

  const startJob = useCallback((job: AccountPortraitJob) => new Promise<string | null>((resolve) => {
    pendingRef.current = { guid: job.guid, resolve };
    setCurrent(job);
  }), []);

  const capture = useCallback((guid: number) => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined;
      const viewer = viewerRef.current;
      if (!pendingRef.current || pendingRef.current.guid !== guid) return;
      if (!viewer) {
        finish(guid, null);
        return;
      }
      try {
        viewer.timeScale = 0;
        viewer.facing = 0;
        viewer.render(0);
        const dataUrl = viewer.canvas.toDataURL("image/webp", 0.9);
        if (!dataUrl.startsWith("data:image/") || dataUrl.length < 1500) throw new Error("El retrato salió vacío.");
        finish(guid, dataUrl);
      } catch (error) {
        console.warn("[ForjaPortrait] no se pudo capturar el retrato del personaje", error);
        finish(guid, null);
      }
    }, SETTLE_MS);
  }, [finish]);

  useEffect(() => {
    if (!supported || !viewerReady || jobs.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const job of jobs) {
        if (cancelled) break;
        const dataUrl = await startJob(job);
        if (cancelled) break;
        if (dataUrl) doneRef.current(job.guid, dataUrl);
        else failRef.current(job.guid);
      }
      if (!cancelled) setCurrent(null);
    })();
    return () => {
      cancelled = true;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (timerRef.current !== undefined) {
        window.clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
      pending?.resolve(null);
      setCurrent(null);
    };
  }, [jobs, supported, viewerReady, startJob]);

  if (!supported) return null;

  return (
    <div className="account-portrait-studio" aria-hidden="true">
      <WowViewer background={null} antialias onViewer={handleViewer}>
        {current ? (
          <Character
            key={current.guid}
            assets={assets}
            appearance={current.appearance}
            onLoad={(instance) => {
              showCharacterFeet(instance);
              capture(current.guid);
            }}
            onError={(error) => {
              console.warn("[ForjaPortrait] no se pudo cargar el personaje", current.guid, error);
              finish(current.guid, null);
            }}
          />
        ) : null}
      </WowViewer>
    </div>
  );
}
