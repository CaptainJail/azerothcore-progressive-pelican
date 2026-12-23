import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Evita que un fallo de render de una sección deje toda la aplicación en blanco/negro. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ForjaUI] error de render", error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback) return this.props.fallback;
    const details = `${this.state.error.message}\n${this.state.error.stack || ""}`.trim();
    return (
      <div className="ui-error-boundary" role="alert">
        <span className="ui-error-icon"><AlertTriangle size={24} aria-hidden="true" /></span>
        <div>
          <h3>Algo falló al mostrar esta sección</h3>
          <p>La tienda sigue disponible. Recarga la interfaz para volver a intentarlo; si el problema continúa, revisa la vista previa 3D o vuelve a Inicio.</p>
          <p className="ui-error-detail"><strong>Detalle técnico:</strong> {this.state.error.message}</p>
          <pre className="ui-error-stack">{details.split("\n").slice(0, 5).join("\n")}</pre>
          <div className="ui-error-actions">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              <RotateCcw size={16} aria-hidden="true" /> Recargar launcher
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => void navigator.clipboard?.writeText(details)}>
              Copiar detalle
            </button>
          </div>
        </div>
      </div>
    );
  }
}
