import { Link } from "react-router-dom";
import { SERVER_TAGLINE } from "../constants";

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="eyebrow">Servidor progresivo · WotLK 3.3.5a</p>
        <h1 id="hero-title">Forja tu camino en Azeroth</h1>
        <p className="hero-lede">
          Un reino independiente para una comunidad pequeña: progresión por fases, parches automáticos
          y una economía que se juega, no se compra.
        </p>
        <p className="hero-note">{SERVER_TAGLINE} · Sin donaciones obligatorias ni ventajas por dinero real.</p>
        <div className="hero-actions">
          <Link className="btn btn-primary" to="/descargar">Descargar launcher</Link>
          <Link className="btn btn-quiet" to="/cuenta">Crear cuenta</Link>
        </div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <img src="/branding/hero-art.svg" alt="" />
      </div>
    </section>
  );
}
