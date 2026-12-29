import { useCallback, useEffect, useState } from "react";
import { getHealth, type Health } from "../api";
import { MedievalIcon } from "./MedievalIcon";
import { WaxSeal } from "./ui/WaxSeal";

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

  const signals = [
    { key: "api", label: "Servicio del launcher", note: "Conexión operativa", ok: state.status === "ok" },
    { key: "auth", label: "Autenticación", note: "Cuentas del reino disponibles", ok: state.status === "ok" },
    { key: "world", label: "Mundo", note: state.status === "ok" ? "Mundo disponible" : "Sin confirmar", ok: state.status === "ok" },
    { key: "client", label: "Cliente local", note: "Launcher y parches desde GitHub", ok: true },
  ];

  return (
    <section className="realm-status panel" aria-label="Estado del reino">
      <header className="realm-status-head">
        <div>
          <p className="eyebrow">Señales del reino</p>
          <h3>{state.health && state.status === "ok" ? state.health.realm : "Forge of Azeroth"}</h3>
        </div>
        <WaxSeal label={state.status === "ok" ? "Todo listo" : state.status === "loading" ? "Comprobando" : "Sin conexión"} tone={state.status === "ok" ? "green" : "red"} />
      </header>
      <ul className="signal-list">
        {signals.map((signal) => (
          <li className={`signal-item${signal.ok ? " is-online" : " is-offline"}`} key={signal.key}>
            <span className="signal-icon" aria-hidden="true"><MedievalIcon name={signal.key === "api" ? "anvil" : signal.key === "auth" ? "checked-shield" : signal.key === "world" ? "crossed-swords" : "backpack"} size={18} /></span>
            <div>
              <strong>{signal.label}</strong>
              <small>{signal.note}</small>
            </div>
            <span className="signal-state">{signal.ok ? "En línea" : "Sin conexión"}</span>
          </li>
        ))}
      </ul>
      {state.status === "error" && (
        <button type="button" className="btn btn-quiet btn-small" onClick={() => void load()}>Reintentar</button>
      )}
    </section>
  );
}
