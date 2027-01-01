import { formatMoney, moneyParts } from "../../utils/format";

interface MoneyAmountProps {
  copper: number;
  compact?: boolean;
  className?: string;
}

/** Muestra oro, plata y cobre con los colores clásicos del juego. */
export function MoneyAmount({ copper, compact = false, className = "" }: MoneyAmountProps) {
  const { gold, silver, copper: bronze } = moneyParts(copper);
  return (
    <span className={`money-amount ${className}`.trim()} aria-label={formatMoney(copper)} title={formatMoney(copper)}>
      {(gold > 0 || !compact) && <span className="coin-gold">{gold.toLocaleString("es")}<small>g</small></span>}
      {(silver > 0 || gold > 0 || !compact) && <span className="coin-silver">{silver}<small>s</small></span>}
      <span className="coin-copper">{bronze}<small>c</small></span>
    </span>
  );
}
