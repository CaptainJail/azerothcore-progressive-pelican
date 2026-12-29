import { Icon, addCollection } from "@iconify/react";
import data from "../data/medieval-icons.json";

let registered = false;

function ensureIcons() {
  if (registered) return;
  addCollection(data as unknown as Parameters<typeof addCollection>[0]);
  registered = true;
}

interface MedievalIconProps {
  name: string;
  size?: number;
  className?: string;
}

/** Icono heráldico offline del set game-icons (el mismo que usa el launcher). */
export function MedievalIcon({ name, size = 20, className = "" }: MedievalIconProps) {
  ensureIcons();
  return (
    <Icon
      icon={`game-icons:${name}`}
      width={size}
      height={size}
      className={`medieval-icon ${className}`.trim()}
      style={{ color: "currentColor" }}
      aria-hidden="true"
    />
  );
}
