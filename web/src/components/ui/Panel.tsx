import type { HTMLAttributes, ReactNode } from "react";
import { MedievalIcon } from "../MedievalIcon";

interface PanelProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
  framed?: boolean;
  eyebrow?: string;
  title?: string;
  icon?: string;
  as?: "section" | "article" | "div";
}

/** Panel del kit del launcher: degradado oscuro, borde fino y esquinas en escuadra opcionales. */
export function Panel({ children, className = "", framed = false, eyebrow, title, icon, as: Tag = "section", ...rest }: PanelProps) {
  return (
    <Tag className={`panel${framed ? " panel-framed" : ""}${className ? ` ${className}` : ""}`} {...rest}>
      {(eyebrow || title || icon) && (
        <header className="panel-heading">
          <div>
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            {title && <h2>{title}</h2>}
          </div>
          {icon && <span className="panel-icon" aria-hidden="true"><MedievalIcon name={icon} size={20} /></span>}
        </header>
      )}
      {children}
    </Tag>
  );
}
