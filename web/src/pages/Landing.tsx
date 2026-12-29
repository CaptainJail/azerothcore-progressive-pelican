import { Link } from "react-router-dom";
import { Hero } from "../components/Hero";
import { HowToPlay } from "../components/HowToPlay";
import { Features } from "../components/Features";
import { RealmStatus } from "../components/RealmStatus";

export function Landing() {
  return (
    <>
      <Hero />
      <div className="section">
        <RealmStatus />
      </div>
      <HowToPlay />
      <Features />
      <section className="section cta-band" aria-label="Entrar al reino">
        <h2>Tu próxima raid empieza aquí</h2>
        <p>Descarga el launcher, crea tu cuenta y entra con tu propio cliente 3.3.5a.</p>
        <div className="hero-actions">
          <Link className="btn btn-primary" to="/descargar">Descargar launcher</Link>
          <Link className="btn btn-quiet" to="/cuenta">Entrar en mi cuenta</Link>
        </div>
      </section>
    </>
  );
}
