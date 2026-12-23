import { BackgroundVideo } from "../BackgroundVideo";

export function AppBackdrop() {
  return (
    <div className="ambient-backdrop" aria-hidden="true">
      <BackgroundVideo />
      <span className="atmo-scrim" />
      <span className="atmo-glow" />
      <span className="atmo-vignette" />
    </div>
  );
}
