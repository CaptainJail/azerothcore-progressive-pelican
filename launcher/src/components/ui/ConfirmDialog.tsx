import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, LoaderCircle, X } from "lucide-react";
import "../../styles/confirm-dialog.css";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  eyebrow?: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger" | "gold";
  icon?: ReactNode;
  busy?: boolean;
  confirmDisabled?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Modal de confirmación reutilizable para acciones sensibles.
 * Atrapa el foco, cierra con Escape o pulsando fuera (si no está ocupado) y lo devuelve al cerrarse.
 */
export function ConfirmDialog({
  open,
  title,
  eyebrow,
  children,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  tone = "default",
  icon,
  busy = false,
  confirmDisabled = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  const busyRef = useRef(busy);
  onCancelRef.current = onCancel;
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => cancelRef.current?.focus(), 30);

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (!busyRef.current) {
          event.preventDefault();
          onCancelRef.current();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      if (event.shiftKey && (active === first || !root.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus && document.contains(previousFocus)) {
        window.setTimeout(() => previousFocus.focus(), 0);
      }
    };
  }, [open]);

  useEffect(() => {
    if (open && busy) dialogRef.current?.focus();
  }, [open, busy]);

  if (!open) return null;

  return createPortal(
    <div
      className="confirm-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className={`confirm-dialog confirm-tone-${tone}`}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
      >
        <button type="button" className="confirm-close" onClick={onCancel} disabled={busy} aria-label="Cerrar confirmación" title="Cerrar">
          <X size={17} aria-hidden="true" />
        </button>
        <div className="confirm-head">
          <span className="confirm-emblem" aria-hidden="true">{icon ?? <AlertTriangle size={23} />}</span>
          <div className="confirm-heading">
            {eyebrow && <p className="eyebrow confirm-eyebrow">{eyebrow}</p>}
            <h2 id={titleId}>{title}</h2>
          </div>
        </div>
        <div id={bodyId} className="confirm-body">{children}</div>
        {error && (
          <div className="form-error confirm-error" role="alert">
            <AlertTriangle size={17} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        <div className="confirm-actions">
          <button ref={cancelRef} type="button" className="btn btn-quiet confirm-cancel" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className="btn btn-primary confirm-accept" onClick={onConfirm} disabled={busy || confirmDisabled} aria-busy={busy || undefined}>
            {busy ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : null}
            {busy ? "Procesando…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
