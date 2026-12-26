import { useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";

interface ToastProps {
  message: string;
  onClose: () => void;
}

/** Aviso flotante para errores que no pertenecen a un formulario. */
export function Toast({ message, onClose }: ToastProps) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    remainingRef.current = Math.min(15000, Math.max(6500, message.length * 60));
  }, [message]);

  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = window.setTimeout(() => closeRef.current(), remainingRef.current);
    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(1500, remainingRef.current - (Date.now() - started));
    };
  }, [paused, message]);

  return (
    <div
      className="toast"
      role="alert"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaused(false); }}
    >
      <AlertTriangle size={17} aria-hidden="true" />
      <span>{message}</span>
      <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar aviso" title="Cerrar aviso"><X size={15} aria-hidden="true" /></button>
    </div>
  );
}
