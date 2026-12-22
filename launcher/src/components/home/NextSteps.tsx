import { ArrowRight, Check, ScrollText } from "lucide-react";
import type { Account, Section } from "../../types";
import { EXPANSION_NAMES } from "../../constants";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";

interface NextStepsProps {
  account: Account;
  gamePath: string;
  onNavigate: (section: Section) => void;
}

/** Lista de pasos recomendados, desde la cuenta hasta el cliente instalado. */
export function NextSteps({ account, gamePath, onNavigate }: NextStepsProps) {
  return (
    <Panel className="steps-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Primeros pasos</p>
          <h3>De la cuenta al mundo</h3>
        </div>
        <span className="panel-icon"><ScrollText size={19} aria-hidden="true" /></span>
      </div>
      <ol className="steps-list">
        <li className="step done">
          <span className="step-mark"><Check size={15} aria-hidden="true" /></span>
          <div>
            <strong>Cuenta del servidor creada</strong>
            <p>Usuario <span className="inline-code">{account.username}</span>, expansión <span className="inline-code">{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</span>.</p>
          </div>
        </li>
        <li className={`step ${gamePath ? "done" : "current"}`}>
          <span className="step-mark">{gamePath ? <Check size={15} aria-hidden="true" /> : "2"}</span>
          <div>
            <strong>Selecciona tu carpeta de juego</strong>
            <p>Puede ser una carpeta vacía para instalar el cliente o una carpeta existente de World of Warcraft para reparar archivos.</p>
          </div>
        </li>
        <li className={`step ${gamePath ? "current" : "upcoming"}`}>
          <span className="step-mark">3</span>
          <div>
            <strong>Descarga el juego y sus parches</strong>
            <p>El cliente completo y las actualizaciones se alojan en la VPS. La tienda de monturas se conectará en la siguiente fase.</p>
          </div>
        </li>
      </ol>
      <div className="steps-footer">
        <Button variant="text" trailing={<ArrowRight size={15} aria-hidden="true" />} onClick={() => onNavigate("patches")}>
          Ir a Juego y parches
        </Button>
      </div>
    </Panel>
  );
}
