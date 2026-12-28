import { Check, Download, FolderOpen } from "lucide-react";
import type { Account, GameStatus, Section } from "../../types";
import { EXPANSION_NAMES } from "../../constants";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MedievalIcon } from "../ui/MedievalIcon";

interface NextStepsProps {
  account: Account;
  gamePath: string;
  gameStatus: GameStatus | null;
  onNavigate: (section: Section) => void;
  onChooseFolder: () => void;
}

/** Camino al reino: cuenta creada, carpeta elegida y cliente instalado, con la acción pendiente. */
export function NextSteps({ account, gamePath, gameStatus, onNavigate, onChooseFolder }: NextStepsProps) {
  const installed = gameStatus?.installed === true;
  const steps = [
    { key: "account", done: true, current: false },
    { key: "folder", done: Boolean(gamePath), current: !gamePath },
    { key: "client", done: installed, current: Boolean(gamePath) && !installed },
  ];
  const doneCount = steps.filter((step) => step.done).length;
  const percent = Math.round((doneCount / steps.length) * 100);

  return (
    <Panel className="home-path" as="section" aria-label="Tu camino al reino">
      <div className="home-path-head">
        <div className="home-path-title">
          <span className="home-path-icon" aria-hidden="true"><MedievalIcon name="anvil" size={22} /></span>
          <div>
            <h3>Tu camino al reino</h3>
            <p>{doneCount} de {steps.length} pasos completados</p>
          </div>
        </div>
        <div className="home-path-meter">
          <div className="home-path-bar" role="img" aria-label={`${doneCount} de ${steps.length} pasos completados`}>
            <span style={{ width: `${percent}%` }} />
          </div>
          <strong>{percent}%</strong>
        </div>
      </div>

      <ol className="home-path-list">
        <li className={`home-path-step${steps[0].done ? " done" : ""}`}>
          <span className="home-path-mark" aria-hidden="true">{steps[0].done ? <Check size={16} /> : "1"}</span>
          <div className="home-path-copy">
            <span className="home-path-state">{steps[0].done ? "Completado" : "En curso"}</span>
            <strong>Cuenta del servidor creada</strong>
            <p>Usuario <span className="inline-code">{account.username}</span>, expansión <span className="inline-code">{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</span>.</p>
          </div>
        </li>
        <li className={`home-path-step${steps[1].done ? " done" : steps[1].current ? " current" : " upcoming"}`}>
          <span className="home-path-mark" aria-hidden="true">{steps[1].done ? <Check size={16} /> : "2"}</span>
          <div className="home-path-copy">
            <span className="home-path-state">{steps[1].done ? "Completado" : "En curso"}</span>
            <strong>Selecciona tu carpeta de juego</strong>
            <p>Puede ser una carpeta vacía para instalar el cliente o una carpeta existente de World of Warcraft para reparar archivos.</p>
          </div>
        </li>
        <li className={`home-path-step${steps[2].done ? " done" : steps[2].current ? " current" : " upcoming"}`}>
          <span className="home-path-mark" aria-hidden="true">{steps[2].done ? <Check size={16} /> : "3"}</span>
          <div className="home-path-copy">
            <span className="home-path-state">{steps[2].done ? "Completado" : steps[2].current ? "En curso" : "Pendiente"}</span>
            <strong>Descarga el juego y sus parches</strong>
            <p>
              {installed
                ? `Cliente${gameStatus?.version ? ` ${gameStatus.version}` : ""} instalado y listo para jugar. Las actualizaciones y reparaciones siguen disponibles en Juego y parches.`
                : "El cliente completo y las actualizaciones están disponibles en el servidor del reino. Con el juego instalado, puedes comprar monturas y otros objetos con el oro de tu personaje."}
            </p>
          </div>
        </li>
      </ol>

      <div className="home-path-footer">
        <p>
          {installed
            ? "Tu cliente está listo. Puedes revisar archivos o aplicar parches cuando quieras."
            : gamePath
              ? "La carpeta está elegida; falta descargar o reparar el cliente del juego."
              : "Empieza eligiendo dónde quieres instalar o reparar tu cliente."}
        </p>
        {!gamePath ? (
          <Button variant="primary" icon={<FolderOpen size={17} aria-hidden="true" />} onClick={onChooseFolder}>Elegir carpeta del juego</Button>
        ) : !installed ? (
          <Button variant="primary" icon={<Download size={16} aria-hidden="true" />} onClick={() => onNavigate("patches")}>Ir a Juego y parches</Button>
        ) : (
          <Button variant="quiet" icon={<Download size={16} aria-hidden="true" />} onClick={() => onNavigate("patches")}>Revisar parches y archivos</Button>
        )}
      </div>
    </Panel>
  );
}
