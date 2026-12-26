import type { ShopItem, ShopOrder } from "../../types";
import { formatFoc } from "../../utils/format";
import { MoneyAmount } from "../ui/MoneyAmount";

interface ShopPriceProps {
  item: Pick<ShopItem, "priceCopper" | "priceFoc" | "allowGold" | "allowFoc">;
  focName?: string;
  compact?: boolean;
}

/** Muestra las monedas aceptadas por un artículo con su precio en cada una. */
export function ShopPrice({ item, focName = "FOC", compact = false }: ShopPriceProps) {
  const parts = [];
  if (item.allowGold) {
    parts.push(<MoneyAmount key="gold" copper={item.priceCopper} compact={compact} />);
  }
  if (item.allowFoc) {
    parts.push(
      <span key="foc" className="shop-price-foc">
        {formatFoc(item.priceFoc, 2)} <small>{focName}</small>
      </span>,
    );
  }
  if (parts.length === 0) return <span className="shop-price-empty">Sin moneda configurada</span>;
  if (parts.length === 1) return <span className="shop-price-single">{parts[0]}</span>;
  return (
    <span className="shop-price-pair">
      {parts[0]}
      <em>o</em>
      {parts[1]}
    </span>
  );
}

interface OrderPriceProps {
  order: Pick<ShopOrder, "currency" | "priceCopper" | "priceFoc">;
  focName?: string;
  compact?: boolean;
}

/** Precio realmente cobrado por un pedido, según la moneda con la que se pagó. */
export function OrderPrice({ order, focName = "FOC", compact = false }: OrderPriceProps) {
  if (order.currency === "foc") {
    return (
      <span className="shop-price-foc">
        {formatFoc(order.priceFoc, 2)} <small>{focName}</small>
      </span>
    );
  }
  return <MoneyAmount copper={order.priceCopper} compact={compact} />;
}
