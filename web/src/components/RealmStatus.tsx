import { useCallback, useEffect, useState } from "react";
import { getHealth, type Health } from "../api";

type State = { status: "loading" | "ok" | "error"; health: Health | null };

export function RealmStatus() {
  const [state, setState] = useState<State>({ status: "loading", health: null });

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, status: "loading" }));
    try {
      const health = await getHealth();
      setState({ status: health.ok ? "ok" : "error", health });
    } catch {
      setState({ status: "error", health: null });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="realm-status" aria-label="Estado del reino">
      <div className={`realm-status-dot ${state.status === "ok" ? "is-online" : ""}`} aria-hidden="true" />
      <div className="realm-status-copy">
        <strong>{state.status === "loading" ? "Comprobando el reino." : state.status === "ok" ? "Reino en línea" : "Reino no disponible ahora"}</strong>
        <span>
          {state.health && state.status === "ok"
            ? `${state.health.realm} · ${state.health.game} · API ${state.health.version}`
            : state.status === "error"
              ? "No pudimos confirmar el estado del servidor. Puedes seguir descargando el launcher o crear tu cuenta."
              : "Consultando el servicio del launcher."}
        </span>
      </div>
      {state.status === "error" && (
        <button type="button" className="btn btn-quiet btn-small" onClick={() => void load()}>Reintentar</button>
      )}
    </section>
  );
}
