export type StatusState = "online" | "offline" | "pending" | "unknown";

interface StatusBadgeProps {
  state: StatusState;
  label: string;
  detail?: string;
}

const STATE_TEXT: Record<StatusState, string> = {
  online: "en línea",
  offline: "sin conexión",
  pending: "comprobando",
  unknown: "desconocido",
};

/** Indicador de estado con texto accesible además del color. */
export function StatusBadge({ state, label, detail }: StatusBadgeProps) {
  return (
    <div className={`status-badge status-${state}`} title={detail}>
      <span className="status-dot" aria-hidden="true" />
      <span className="status-label">{label}<span className="sr-only">: {STATE_TEXT[state] ?? state}</span></span>
      {detail && <span className="status-detail">{detail}</span>}
    </div>
  );
}
