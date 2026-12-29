import { Link } from "react-router-dom";
import { LAUNCHER_DOWNLOAD_URL, LAUNCHER_VERSION } from "../constants";

export function Download() {
  return (
    <section className="section narrow-page" aria-labelledby="download-title">
      <p className="eyebrow">Descarga del launcher</p>
      <h1 id="download-title">Instala el launcher de Forge of Azeroth</h1>
      <p className="page-lede">
        El launcher configura el realmlist, descarga los parches del servidor y te deja jugar con tu propio
        cliente de World of Warcraft 3.3.5a.
      </p>
      <div className="panel download-panel">
        <h2>Windows 10/11 de 64 bits · v{LAUNCHER_VERSION}</h2>
        <p>Instalador NSIS de Forge of Azeroth, publicado en GitHub Releases.</p>
        <p className="form-hint">El instalador no está firmado con Authenticode: Windows puede avisar de editor desconocido. Descárgalo solo desde este enlace de GitHub.</p>
        <a className="btn btn-primary" href={LAUNCHER_DOWNLOAD_URL} rel="noreferrer">Descargar instalador (.exe)</a>
      </div>
      <ol className="install-steps">
        <li>Descarga y ejecuta el instalador.</li>
        <li>Abre el launcher e inicia sesión con tu cuenta (o <Link to="/cuenta">créala aquí</Link>).</li>
        <li>Indica la carpeta de tu World of Warcraft 3.3.5a.</li>
        <li>Pulsa <strong>Jugar</strong>. Los parches se descargan automáticamente.</li>
      </ol>
      <p className="form-hint">
        Necesitas tu propio cliente 3.3.5a. No distribuimos el juego completo, solo los parches y el launcher.
      </p>
    </section>
  );
}
