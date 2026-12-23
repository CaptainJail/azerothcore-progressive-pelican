import backgroundVideo from "../video/background.mp4";

interface BackgroundVideoProps {
  className?: string;
}

/** Video de fondo del reino: decorativo, silenciado y en bucle. */
export function BackgroundVideo({ className = "" }: BackgroundVideoProps) {
  return (
    <video
      className={`bg-video ${className}`.trim()}
      src={backgroundVideo}
      poster="/branding/hero-art.svg"
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
      disablePictureInPicture
    />
  );
}
