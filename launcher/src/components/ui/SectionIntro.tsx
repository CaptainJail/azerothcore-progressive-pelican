import type { ReactNode } from "react";

interface SectionIntroProps {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}

/** Cabecera editorial de una sección (título grande + explicación). */
export function SectionIntro({ title, description, actions }: SectionIntroProps) {
  return (
    <header className="page-intro">
      <div>
        <h1>{title}</h1>
        {description && <p className="page-intro-description">{description}</p>}
      </div>
      {actions && <div className="page-intro-actions">{actions}</div>}
    </header>
  );
}
