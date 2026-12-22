import { AlertTriangle, X } from "lucide-react";

interface ToastProps {
  message: string;
  onClose: () => void;
}

/** Aviso flotante para errores que no pertenecen a un formulario. */
export function Toast({ message, onClose }: ToastProps) {
  return (
    <div className="toast" role="alert">
      <AlertTriangle size={17} aria-hidden="true" />
      <span>{message}</span>
      <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar aviso" title="Cerrar aviso"><X size={15} aria-hidden="true" /></button>
    </div>
  );
}
