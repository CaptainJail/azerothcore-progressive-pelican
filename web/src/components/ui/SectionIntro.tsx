interface SectionIntroProps {
  eyebrow: string;
  title: string;
  description?: string;
}

/** Cabecera de sección con la jerarquía del launcher: kicker, título serif y descripción corta. */
export function SectionIntro({ eyebrow, title, description }: SectionIntroProps) {
  return (
    <header className="section-intro">
      <p className="eyebrow">{eyebrow}</p>
      <h2>{title}</h2>
      {description && <p className="section-description">{description}</p>}
    </header>
  );
}
