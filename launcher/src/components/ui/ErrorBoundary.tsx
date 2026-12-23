import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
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
    return (
      <div className="ui-error-boundary" role="alert">
        <span className="ui-error-icon"><AlertTriangle size={24} aria-hidden="true" /></span>
        <div>
          <h3>Algo falló al mostrar esta sección</h3>
          <p>La tienda sigue disponible. Recarga la interfaz para volver a intentarlo; si el problema continúa, revisa la vista previa 3D o vuelve a Inicio.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            <RotateCcw size={16} aria-hidden="true" /> Recargar launcher
          </button>
        </div>
      </div>
    );
  }
}
