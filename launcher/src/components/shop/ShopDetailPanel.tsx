import { Check, Coins, LoaderCircle, LockKeyhole, Mail, ShoppingBag, Swords } from "lucide-react";
import type { CharacterSummary, ShopItem } from "../../types";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MoneyAmount } from "../ui/MoneyAmount";
import { ModelPreview } from "./ModelPreview";

interface ShopDetailPanelProps {
  item: ShopItem | null;
  character: CharacterSummary | null;
  busy: boolean;
  storeReady: boolean;
  gamePath: string;
  orderMessage: { kind: "pending" | "success" | "error"; text: string } | null;
  onBuy: () => void;
}

/** Panel de detalle del producto seleccionado y confirmación de compra. */
export function ShopDetailPanel({ item, character, busy, storeReady, gamePath, orderMessage, onBuy }: ShopDetailPanelProps) {
  if (!item) {
    return (
      <Panel className="shop-detail-panel shop-detail-empty">
        <span className="shop-detail-glyph"><ShoppingBag size={26} aria-hidden="true" /></span>
        <h3>Elige un artículo</h3>
        <p>Selecciona un producto del catálogo para ver su precio, requisitos y si tu personaje puede comprarlo.</p>
      </Panel>
    );
  }
  const Icon = item.kind === "mount" ? Swords : Mail;
  const disabled = busy || !item.available || !character || !storeReady;
  return (
    <Panel className="shop-detail-panel">
      <div className="shop-detail-head">
        <span className="shop-detail-glyph"><Icon size={24} aria-hidden="true" /></span>
        <div>
          <p className="eyebrow">{item.category}</p>
          <h3>{item.name}</h3>
        </div>
      </div>
      <p className="shop-detail-description">{item.description || (item.kind === "mount" ? "Se aprenderá como montura en tu personaje." : "Se entregará por correo del juego a tu personaje.")}</p>
      <ModelPreview item={item} gamePath={gamePath} />

      <dl className="shop-detail-facts">
        <div><dt>Precio</dt><dd><MoneyAmount copper={item.priceCopper} /></dd></div>
        <div><dt>Entrega</dt><dd>{item.kind === "mount" ? "Se aprende al instante" : item.quantity > 1 ? `Correo del juego ×${item.quantity}` : "Correo del juego"}</dd></div>
        <div><dt>Referencia</dt><dd>{item.kind === "mount" ? `Hechizo #${item.refId}` : `Item #${item.refId}`}</dd></div>
      </dl>

      {item.requirements.reqLabel && (
        <p className="shop-requirement-note"><strong>Requisito especial:</strong> {item.requirements.reqLabel}</p>
      )}

      <div className={`shop-buy-state ${item.owned ? "owned" : item.available ? "ready" : "blocked"}`}>
        {item.owned ? <Check size={16} aria-hidden="true" /> : item.available ? <Coins size={16} aria-hidden="true" /> : <LockKeyhole size={16} aria-hidden="true" />}
        <span>{item.owned ? "Ya tienes este artículo." : item.available ? "Tu personaje puede comprarlo ahora." : item.reason || "Selecciona un personaje para comprobar la compra."}</span>
      </div>

      {!storeReady && (
        <div className="shop-buy-state blocked">
          <LockKeyhole size={16} aria-hidden="true" />
          <span>La tienda está en mantenimiento o el puente de compras no responde. Inténtalo en unos instantes.</span>
        </div>
      )}

      {character && (
        <div className="shop-buy-character">
          <span className="character-pill-avatar" aria-hidden="true">{character.name.slice(0, 1)}</span>
          <div>
            <strong>{character.name}</strong>
            <small>Nv. {character.level} · {character.online ? "En línea" : "Desconectado"} · <MoneyAmount copper={character.money} compact /></small>
          </div>
        </div>
      )}

      {orderMessage && (
        <div className={`form-${orderMessage.kind === "error" ? "error" : "notice"} shop-order-message`} role={orderMessage.kind === "error" ? "alert" : "status"}>
          {orderMessage.kind === "pending" ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : orderMessage.kind === "success" ? <Check size={17} aria-hidden="true" /> : <LockKeyhole size={17} aria-hidden="true" />}
          <span>{orderMessage.text}</span>
        </div>
      )}

      <Button variant="primary" block loading={busy} disabled={disabled} icon={item.kind === "mount" ? <Swords size={17} aria-hidden="true" /> : <ShoppingBag size={17} aria-hidden="true" />} onClick={onBuy}>
        {busy ? "Procesando compra…" : item.owned ? "Ya es tuya" : `Comprar${item.priceCopper > 0 ? ` por ${Math.floor(item.priceCopper / 10000)}g` : ""}`}
      </Button>
      <p className="form-hint">El servidor comprueba el oro y entrega el artículo. Puedes comprar con el personaje conectado o desconectado.</p>
    </Panel>
  );
}
