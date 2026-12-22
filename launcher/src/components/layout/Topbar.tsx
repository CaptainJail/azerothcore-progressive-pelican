import { Settings } from "lucide-react";
import type { Health, Section } from "../../types";
import { SECTION_META } from "../../constants";
import { Button } from "../ui/Button";
import { StatusBadge } from "../ui/StatusBadge";

interface TopbarProps {
  section: Section;
  health: Health | null;
  healthError: string | null;
  onOpenSettings: () => void;
}

/** Cabecera del área principal: título de sección, estado y acceso a ajustes. */
export function Topbar({ section, health, healthError, onOpenSettings }: TopbarProps) {
  const meta = SECTION_META[section];
  return (
    <header className="topbar">
      <div>
        <p className="eyebrow">Panel del reino</p>
        <h2>{meta.label}</h2>
        <p className="topbar-subtitle">{meta.subtitle}</p>
      </div>
      <div className="topbar-actions">
        <div className="topbar-status">
          <StatusBadge state={health?.ok ? "online" : healthError ? "offline" : "pending"} label={health?.ok ? "Servidor conectado" : healthError ? "Servidor sin conexión" : "Conectando"} />
        </div>
        <Button variant="icon" icon={<Settings size={18} aria-hidden="true" />} title="Abrir ajustes" aria-label="Abrir ajustes" onClick={onOpenSettings} />
      </div>
    </header>
  );
}
