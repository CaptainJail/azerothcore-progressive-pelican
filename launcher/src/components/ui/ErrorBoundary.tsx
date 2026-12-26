import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  copied: "idle" | "ok" | "fail";
}

/** Evita que un fallo de render de una sección deje toda la aplicación en blanco/negro. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, copied: "idle" };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error, copied: "idle" };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ForjaUI] error de render", error, info);
  }

  async copyDetails(details: string) {
    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: "ok" });
    } catch {
      this.setState({ copied: "fail" });
    }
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
          <p>Puedes recargar la interfaz para volver a intentarlo. Si el problema continúa, revisa la vista previa 3D o copia el detalle para soporte.</p>
          <details className="ui-error-details">
            <summary>Detalle técnico</summary>
            <p className="ui-error-detail"><strong>Mensaje:</strong> {this.state.error.message}</p>
            <pre className="ui-error-stack">{details.split("\n").slice(0, 5).join("\n")}</pre>
          </details>
          <div className="ui-error-actions">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              <RotateCcw size={16} aria-hidden="true" /> Recargar interfaz
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => void this.copyDetails(details)}>
              {this.state.copied === "ok" ? "Detalle copiado" : "Copiar detalle"}
            </button>
            {this.state.copied === "fail" && <span role="status" className="small-muted">No se pudo copiar al portapapeles.</span>}
          </div>
        </div>
      </div>
    );
  }
}
