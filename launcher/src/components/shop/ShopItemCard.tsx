import { Check, Package, Sparkles, Swords } from "lucide-react";
import type { ShopItem } from "../../types";
import { ShopPrice } from "./ShopPrice";

interface ShopItemCardProps {
  item: ShopItem;
  focName: string;
  selected: boolean;
  onSelect: () => void;
}

/** Tarjeta de producto de la tienda. */
export function ShopItemCard({ item, focName, selected, onSelect }: ShopItemCardProps) {
  const Icon = item.kind === "mount" ? Swords : Package;
  const status = item.owned ? "owned" : item.available ? "available" : "locked";
  return (
    <button
      type="button"
      className={`shop-item-card${selected ? " selected" : ""} shop-item-${status}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <div className="shop-item-top">
        <span className="shop-item-icon"><Icon size={24} aria-hidden="true" /></span>
        <span className="shop-item-category">{item.category}</span>
        {item.owned && <span className="shop-item-owned"><Check size={13} aria-hidden="true" /> Tuya</span>}
      </div>
      <strong className="shop-item-name">{item.name}</strong>
      <p className="shop-item-description">{item.description || (item.kind === "mount" ? "Montura del reino." : "Artículo entregado por correo del juego.")}</p>
      <div className="shop-item-footer">
        <ShopPrice item={item} focName={focName} />
        <span className={`shop-item-status status-${status}`}>
          {item.owned ? "En tu colección" : item.available ? "Disponible" : "No disponible"}
        </span>
      </div>
      {item.kind === "mount" && <Sparkles size={13} className="shop-item-spark" aria-hidden="true" />}
    </button>
  );
}
