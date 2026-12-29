import { Link } from "react-router-dom";
import { SERVER_TAGLINE } from "../constants";
import { MedievalIcon } from "./MedievalIcon";

export function Hero() {
  return (
    <section className="hero hero-framed" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="hero-kicker"><MedievalIcon name="castle" size={16} /> Servidor progresivo · WotLK 3.3.5a</p>
        <h1 id="hero-title">Forja tu camino <span>en Azeroth</span></h1>
        <p className="hero-lede">
          Un reino independiente para una comunidad pequeña: progresión por fases, parches automáticos
          y una economía que se juega, no se compra.
        </p>
        <p className="hero-note">{SERVER_TAGLINE} · Sin donaciones obligatorias ni ventajas por dinero real.</p>
        <div className="hero-actions">
          <Link className="btn btn-primary" to="/descargar">Descargar launcher</Link>
          <Link className="btn btn-quiet" to="/cuenta">Crear cuenta</Link>
        </div>
        <ul className="hero-facts" aria-label="Datos rápidos del reino">
          <li><MedievalIcon name="backpack" size={15} /> Cliente 3.3.5a propio</li>
          <li><MedievalIcon name="round-shield" size={15} /> FOC solo con oro</li>
          <li><MedievalIcon name="anvil" size={15} /> Parches automáticos</li>
        </ul>
      </div>
      <div className="hero-art" aria-hidden="true">
        <img src="/branding/hero-art.svg" alt="" />
      </div>
    </section>
  );
}
