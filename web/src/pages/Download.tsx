import { Link } from "react-router-dom";
import { LAUNCHER_DOWNLOAD_URL, LAUNCHER_VERSION } from "../constants";
import { Panel } from "../components/ui/Panel";
import { StepsPath } from "../components/ui/StepsPath";
import { MedievalIcon } from "../components/MedievalIcon";

export function Download() {
  return (
    <section className="section narrow-page" aria-labelledby="download-title">
      <p className="eyebrow">Descarga del launcher</p>
      <h1 id="download-title">Instala el launcher de Forge of Azeroth</h1>
      <p className="page-lede">
        El launcher configura el realmlist, descarga los parches del servidor y te deja jugar con tu propio
        cliente de World of Warcraft 3.3.5a.
      </p>
      <Panel className="download-panel" eyebrow="Cliente del reino" title={`Windows 10/11 · v${LAUNCHER_VERSION}`} icon="anvil" framed>
        <p>Instalador NSIS publicado en GitHub Releases. Descárgalo solo desde este enlace.</p>
        <a className="btn btn-primary" href={LAUNCHER_DOWNLOAD_URL} rel="noreferrer"><MedievalIcon name="anvil" size={18} /> Descargar instalador (.exe)</a>
        <p className="form-hint">El instalador no está firmado con Authenticode: Windows puede avisar de editor desconocido.</p>
      </Panel>
      <StepsPath
        steps={[
          { title: "Ejecuta el instalador", text: "Descarga y abre el archivo .exe en tu PC con Windows de 64 bits.", action: null },
          { title: "Inicia sesión", text: "Entra con tu cuenta del reino o créala desde esta misma web.", action: <Link className="text-link" to="/cuenta">Crear cuenta</Link> },
          { title: "Elige tu carpeta de WoW", text: "Indica dónde tienes tu World of Warcraft 3.3.5a. Los parches se descargan solos y luego pulsas Jugar.", action: null },
        ]}
      />
      <div className="download-facts">
        <div className="download-fact">
          <MedievalIcon name="checked-shield" size={18} />
          <div><strong>Verificación de archivos</strong><small>Cada parche se comprueba antes de aplicarse, con copia de seguridad para volver atrás.</small></div>
        </div>
        <div className="download-fact">
          <MedievalIcon name="coins" size={18} />
          <div><strong>Tienda y economía</strong><small>FOC conseguido con oro, subastas, inventario y mercado de personajes desde el launcher.</small></div>
        </div>
        <div className="download-fact">
          <MedievalIcon name="tied-scroll" size={18} />
          <div><strong>Cuenta y comunidad</strong><small>Personajes, amigos, mensajería y estado del reino en la misma app que usas para jugar.</small></div>
        </div>
      </div>
      <p className="form-hint">
        Necesitas tu propio cliente 3.3.5a. No distribuimos el juego completo, solo los parches y el launcher.
      </p>
    </section>
  );
}
