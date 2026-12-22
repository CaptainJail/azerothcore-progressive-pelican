import type { ReactNode } from "react";
import { Panel } from "../ui/Panel";

interface ShopFeatureCardProps {
  icon: ReactNode;
  title: string;
  description: string;
  index: string;
}

/** Tarjeta de característica de la tienda; los datos reales llegarán del VPS. */
export function ShopFeatureCard({ icon, title, description, index }: ShopFeatureCardProps) {
  return (
    <Panel className="shop-feature-card" as="article">
      <div className="shop-feature-top">
        <span className="shop-feature-icon">{icon}</span>
        <span className="shop-feature-index">{index}</span>
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
    </Panel>
  );
}
