import { useCallback, useEffect, useRef, useState } from "react";
import type { Viewer } from "@roboto_/wotlk-viewer-core";
import { failImage, getCachedImage, imageFailed, loadImage, rememberImage, saveImage } from "../utils/portraitCache";

export interface CaptureJob {
  key: string;
}

interface CaptureQueueOptions<J extends CaptureJob> {
  jobs: J[];
  enabled: boolean;
  settleMs: number;
  capture: (viewer: Viewer) => Promise<string | null>;
}

export interface CaptureQueue<J extends CaptureJob> {
  viewerReady: boolean;
  current: J | null;
  handleViewer: (viewer: Viewer) => void;
  handleLoad: (key: string) => void;
  fail: (key: string) => void;
}

/**
 * Cola de capturas con un único WebGL oculto: procesa de a un trabajo, salta los ya cacheados
 * o fallidos y cancela la cola al desmontar o al cambiar la lista de trabajos.
 */
export function useViewerCaptureQueue<J extends CaptureJob>({ jobs, enabled, settleMs, capture }: CaptureQueueOptions<J>): CaptureQueue<J> {
  const [viewerReady, setViewerReady] = useState(false);
  const [current, setCurrent] = useState<J | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const pendingRef = useRef<{ key: string; resolve: (value: string | null) => void } | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const captureRef = useRef(capture);
  captureRef.current = capture;

  const finish = useCallback((key: string, dataUrl: string | null) => {
    const pending = pendingRef.current;
    if (!pending || pending.key !== key) return;
    pendingRef.current = null;
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    pending.resolve(dataUrl);
  }, []);

  const handleViewer = useCallback((viewer: Viewer) => {
    // Sin bucle de animación: el render solo ocurre al capturar.
    viewer.stop();
    viewer.renderer.setPixelRatio(1);
    viewer.resize();
    viewerRef.current = viewer;
    setViewerReady(true);
  }, []);

  const startJob = useCallback((job: J) => new Promise<string | null>((resolve) => {
    pendingRef.current = { key: job.key, resolve };
    setCurrent(job);
  }), []);

  const handleLoad = useCallback((key: string) => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined;
      const viewer = viewerRef.current;
      if (!pendingRef.current || pendingRef.current.key !== key) return;
      if (!viewer) {
        finish(key, null);
        return;
      }
      captureRef.current(viewer).then(
        (dataUrl) => finish(key, dataUrl),
        () => finish(key, null),
      );
    }, settleMs);
  }, [finish, settleMs]);

  useEffect(() => {
    if (!enabled || !viewerReady || jobs.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const job of jobs) {
        if (cancelled) break;
        if (getCachedImage(job.key) || imageFailed(job.key)) continue;
        const cached = await loadImage(job.key);
        if (cancelled) break;
        if (cached) continue;
        const dataUrl = await startJob(job);
        if (cancelled) break;
        if (!dataUrl) {
          failImage(job.key);
          continue;
        }
        rememberImage(job.key, dataUrl);
        await saveImage(job.key, dataUrl);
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
  }, [jobs, enabled, viewerReady, startJob]);

  const fail = useCallback((key: string) => finish(key, null), [finish]);

  return { viewerReady, current, handleViewer, handleLoad, fail };
}
