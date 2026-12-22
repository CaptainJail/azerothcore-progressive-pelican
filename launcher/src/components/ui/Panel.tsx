import type { HTMLAttributes, ReactNode } from "react";

interface PanelProps extends HTMLAttributes<HTMLElement> {
  as?: "section" | "article" | "div" | "aside";
  children: ReactNode;
}

/** Superficie base de tarjetas y paneles. El estilo vive en `styles/ui.css`. */
export function Panel({ as: Tag = "section", className = "", children, ...rest }: PanelProps) {
  return <Tag className={`panel ${className}`.trim()} {...rest}>{children}</Tag>;
}
