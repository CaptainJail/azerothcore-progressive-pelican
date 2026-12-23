import { Play } from "lucide-react";
import { Button } from "../ui/Button";

interface PlayButtonProps {
  variant: "hero" | "sidebar";
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * Botón Jugar. `hero` usa el botón principal existente en Inicio;
 * `sidebar` replica el lenguaje vertical de los accesos laterales.
 */
export function PlayButton({ variant, loading = false, disabled = false, onClick }: PlayButtonProps) {
  if (variant === "hero") {
    return (
      <Button
        variant="primary"
        icon={<Play size={18} fill="currentColor" aria-hidden="true" />}
        loading={loading}
        disabled={disabled}
        onClick={onClick}
        className="hero-play-button"
      >
        {loading ? "Iniciando sesión…" : "Jugar"}
      </Button>
    );
  }
  return (
    <button
      type="button"
      className="side-play-button"
      onClick={onClick}
      disabled={disabled || loading}
      title="Jugar con la cuenta iniciada"
      aria-label={loading ? "Iniciando sesión en el juego" : "Jugar"}
    >
      {loading ? <span className="side-play-spinner" aria-hidden="true" /> : <Play size={20} fill="currentColor" aria-hidden="true" />}
      <span>{loading ? "Abriendo…" : "Jugar"}</span>
    </button>
  );
}
