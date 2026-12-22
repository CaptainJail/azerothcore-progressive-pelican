export type StatusState = "online" | "offline" | "pending" | "unknown";

interface StatusBadgeProps {
  state: StatusState;
  label: string;
  detail?: string;
}

/** Indicador de estado con punto luminoso para API, autenticación, mundo o descarga. */
export function StatusBadge({ state, label, detail }: StatusBadgeProps) {
  return (
    <div className={`status-badge status-${state}`} title={detail}>
      <span className="status-dot" aria-hidden="true" />
      <span className="status-label">{label}</span>
      {detail && <span className="status-detail">{detail}</span>}
    </div>
  );
}
