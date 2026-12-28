import { useEffect, useRef, useState } from "react";
import backgroundVideo from "../video/background.mp4";

interface BackgroundVideoProps {
  className?: string;
}

/**
 * Video de fondo del reino: decorativo, silenciado y en bucle. No se descarga con
 * movimiento reducido ni en ventanas compactas (se usa el póster), y se pausa al ocultar la app.
 */
export function BackgroundVideo({ className = "" }: BackgroundVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const compact = window.matchMedia("(max-width: 760px)");
    const update = () => setEnabled(!reduce.matches && !compact.matches);
    update();
    reduce.addEventListener?.("change", update);
    compact.addEventListener?.("change", update);
    return () => {
      reduce.removeEventListener?.("change", update);
      compact.removeEventListener?.("change", update);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!enabled || !video) return;
    const sync = () => {
      if (document.visibilityState === "visible") void video.play().catch(() => undefined);
      else video.pause();
    };
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      document.removeEventListener("visibilitychange", sync);
      video.pause();
    };
  }, [enabled]);

  if (!enabled) {
    return <div className={`bg-video bg-video-poster ${className}`.trim()} aria-hidden="true" />;
  }

  return (
    <video
      ref={videoRef}
      className={`bg-video ${className}`.trim()}
      src={backgroundVideo}
      poster="/branding/hero-art.svg"
      autoPlay
      muted
      loop
      playsInline
      preload="metadata"
      aria-hidden="true"
      tabIndex={-1}
      disablePictureInPicture
    />
  );
}
