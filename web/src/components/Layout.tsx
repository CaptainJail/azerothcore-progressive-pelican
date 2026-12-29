import { Link, NavLink, Outlet } from "react-router-dom";
import { Logo } from "./Logo";

export function Layout() {
  const year = new Date().getFullYear();
  return (
    <div className="site-shell">
      <a className="skip-link" href="#contenido">Saltar al contenido</a>
      <header className="site-header">
        <Link to="/" className="brand-link" aria-label="Forge of Azeroth, inicio"><Logo /></Link>
        <nav className="site-nav" aria-label="Navegación principal">
          <NavLink to="/" end>Inicio</NavLink>
          <NavLink to="/descargar">Descargar</NavLink>
          <NavLink to="/faq">Preguntas</NavLink>
          <NavLink className="nav-cta" to="/cuenta">Tu cuenta</NavLink>
        </nav>
      </header>
      <main id="contenido" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="site-footer">
        <div>
          <Logo small />
          <p>Servidor independiente para una comunidad pequeña. Sin ánimo de lucro.</p>
        </div>
        <p className="footer-legal">Forge of Azeroth es un proyecto de fans. No está afiliado, patrocinado ni aprobado por Blizzard Entertainment, Inc. World of Warcraft es una marca de sus respectivos propietarios. {year}.</p>
      </footer>
    </div>
  );
}
