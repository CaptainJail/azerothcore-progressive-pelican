import { useState } from "react";
import type { ShopItem } from "../../types";
import { MedievalIcon } from "../ui/MedievalIcon";
import { useCachedImage } from "../../utils/portraitCache";
import { ShopPrice } from "./ShopPrice";

interface ShopItemCardProps {
  item: ShopItem;
  focName: string;
  iconBase?: string | null;
  mountKey?: string | null;
  selected: boolean;
  onSelect: () => void;
}

/** Tarjeta de producto del bazar con arte real o emblema heráldico de respaldo. */
export function ShopItemCard({ item, focName, iconBase, mountKey, selected, onSelect }: ShopItemCardProps) {
  const [artFailed, setArtFailed] = useState(false);
  const status = item.owned ? "owned" : item.available ? "available" : "locked";
  const isMount = item.kind === "mount";
  const thumbUrl = useCachedImage(isMount ? mountKey ?? null : null);
  const displayId = item.displayId;
  const normalizedIcon = item.iconName?.toLowerCase().replace(/[^a-z0-9_]/g, "") || null;
  const legacyIcon = !normalizedIcon && item.icon && !["mount", "item"].includes(item.icon.toLowerCase())
    ? item.icon.replace(/\\/g, "/").split("/").pop()?.replace(/\.blp$/i, "")?.toLowerCase().replace(/[^a-z0-9_]/g, "") || null
    : null;
  const iconName = normalizedIcon ?? legacyIcon;
  // En monturas displayId es un CreatureDisplayID, no un ItemDisplayInfoID:
  // no debe usarse en /icons/display ni heredar el icono de un ítem cualquiera.
  const artUrl = !isMount && iconBase && !artFailed
    ? iconName
      ? `${iconBase}/icons/${encodeURIComponent(iconName)}.png`
      : displayId && displayId > 0
        ? `${iconBase}/icons/display/${displayId}.png`
        : null
    : null;
  return (
    <button
      type="button"
      className={`shop-item-card relic-card shop-item-${status}${selected ? " selected" : ""}${item.kind === "mount" ? " is-mount" : " is-item"}`}
      onClick={onSelect}
      aria-pressed={selected}
      data-sku={item.sku}
    >
      <div className="shop-card-art">
        {isMount ? (
          thumbUrl
            ? <img className="shop-card-thumb" src={thumbUrl} alt="" draggable={false} />
            : <span className="shop-card-fallback"><MedievalIcon name="horse-head" size={74} /></span>
        ) : artUrl ? (
          <img src={artUrl} alt="" loading="lazy" onError={() => setArtFailed(true)} />
        ) : (
          <span className="shop-card-fallback"><MedievalIcon name="tied-scroll" size={58} /></span>
        )}
        <span className="shop-card-vignette" aria-hidden="true" />
        {item.owned && <span className="wax-seal"><MedievalIcon name="checked-shield" size={13} /> Tuya</span>}
        {!item.owned && !item.available && <span className="shop-card-ribbon">No disponible</span>}
      </div>
      <div className="shop-card-body">
        <p className="shop-card-category">{item.category}</p>
        <strong className="shop-item-name">{item.name}</strong>
        <p className="shop-item-description">{item.description || (item.kind === "mount" ? "Montura del reino." : "Artículo entregado por correo del juego.")}</p>
        <div className="shop-item-footer">
          <ShopPrice item={item} focName={focName} />
          <span className={`shop-item-status status-${status}`}>
            {item.owned ? "En tu colección" : item.available ? "Disponible" : "No disponible"}
          </span>
        </div>
      </div>
    </button>
  );
}
