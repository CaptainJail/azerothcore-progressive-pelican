import { useEffect, useState } from "react";
import { Check, ShoppingBag } from "lucide-react";
import type { CharacterSummary, FocWallet, ShopCatalogResponse, ShopItem } from "../../types";
import { formatFoc, formatMoney } from "../../utils/format";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { MoneyAmount } from "../ui/MoneyAmount";

type PaymentCurrency = "gold" | "foc";

interface ShopPurchaseDialogProps {
  item: ShopItem | null;
  character: CharacterSummary | null;
  catalog: ShopCatalogResponse | null;
  focWallet: FocWallet | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (currency: PaymentCurrency) => void;
}

/** Elección de moneda (oro/FOC con conversión visible) y confirmación final de compra. */
export function ShopPurchaseDialog({ item, character, catalog, focWallet, busy, error, onCancel, onConfirm }: ShopPurchaseDialogProps) {
  const [choice, setChoice] = useState<PaymentCurrency | null>(null);
  const sku = item?.sku ?? null;

  useEffect(() => {
    if (!sku || !item) {
      setChoice(null);
      return;
    }
    if (item.allowGold && !item.allowFoc) setChoice("gold");
    else if (item.allowFoc && !item.allowGold) setChoice("foc");
    else setChoice(null);
    // El SKU identifica el artículo; al cambiar de artículo se reinicia la elección.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku]);

  if (!item) return null;

  const focName = catalog?.focName || focWallet?.name || "FOC";
  const focEnabled = catalog?.focEnabled !== false;
  const buyRate = catalog?.focBuyRateCopper ?? 0;
  const focCenti = Math.round(item.priceFoc * 100);
  const walletCenti = Math.round((focWallet?.balance ?? 0) * 100);
  const goldAffordable = Boolean(character && character.money >= item.priceCopper);
  const focAffordable = focEnabled && Boolean(focWallet) && walletCenti >= focCenti;
  const goldMissing = Math.max(0, item.priceCopper - (character?.money ?? 0));
  const focMissing = Math.max(0, focCenti - walletCenti);
  const focGoldEquivalent = buyRate > 0 ? Math.round((focCenti * buyRate) / 100) : 0;
  const selectedAffordable = choice === "gold" ? goldAffordable : choice === "foc" ? focAffordable : false;
  const confirmLabel = choice === "gold"
    ? `Pagar ${formatMoney(item.priceCopper)}`
    : choice === "foc"
      ? `Pagar ${formatFoc(item.priceFoc, 2)} ${focName}`
      : "Elige moneda";

  function select(currency: PaymentCurrency) {
    if (busy) return;
    if (currency === "gold" && !goldAffordable) return;
    if (currency === "foc" && !focAffordable) return;
    setChoice(currency);
  }

  return (
    <ConfirmDialog
      open
      title="Confirmar compra"
      eyebrow={item.category}
      icon={<ShoppingBag size={23} aria-hidden="true" />}
      tone="gold"
      confirmLabel={confirmLabel}
      cancelLabel="Volver"
      busy={busy}
      confirmDisabled={!choice || !selectedAffordable}
      error={error}
      onConfirm={() => {
        if (choice && selectedAffordable && !busy) onConfirm(choice);
      }}
      onCancel={onCancel}
    >
      <p>
        Vas a comprar <strong>{item.name}</strong> para <strong>{character?.name ?? "tu personaje"}</strong>.
        {item.kind === "mount" ? " La montura se aprenderá en el personaje." : " El artículo llegará por correo del juego."}
      </p>

      {item.allowGold && item.allowFoc && (
        <p className="confirm-note">Este artículo acepta oro o {focName}. Elige con qué moneda quieres pagar; la conversión se muestra en ambas.</p>
      )}

      <div className="currency-choice-list" role="radiogroup" aria-label="Moneda de pago">
        {item.allowGold && (
          <button
            type="button"
            role="radio"
            aria-checked={choice === "gold"}
            className={`currency-choice${choice === "gold" ? " selected" : ""}`}
            disabled={busy || !goldAffordable}
            onClick={() => select("gold")}
          >
            <span className="currency-choice-symbol gold" aria-hidden="true">ORO</span>
            <span className="currency-choice-copy">
              <strong>Oro del personaje</strong>
              <small>Sale del oro de {character?.name ?? "tu personaje"}.</small>
              <small>Equivale a {formatFoc(item.priceFoc, 2)} {focName} según la tasa de compra.</small>
              <small className={goldAffordable ? "" : "currency-shortfall"}>
                {!character ? "Selecciona un personaje." : goldAffordable ? `Disponible: ${formatMoney(character.money)}` : `Te faltan ${formatMoney(goldMissing)}.`}
              </small>
            </span>
            <span className="currency-choice-price">
              <strong><MoneyAmount copper={item.priceCopper} compact /></strong>
              <small>precio en oro</small>
              {choice === "gold" && <Check size={17} className="currency-choice-check" aria-hidden="true" />}
            </span>
          </button>
        )}

        {item.allowFoc && (
          <button
            type="button"
            role="radio"
            aria-checked={choice === "foc"}
            className={`currency-choice${choice === "foc" ? " selected" : ""}`}
            disabled={busy || !focAffordable}
            onClick={() => select("foc")}
          >
            <span className="currency-choice-symbol" aria-hidden="true">{focName.slice(0, 4).toUpperCase()}</span>
            <span className="currency-choice-copy">
              <strong>Cartera {focName}</strong>
              <small>Se descuenta de tu cartera {focName} de la cuenta.</small>
              <small>Equivale a {formatMoney(focGoldEquivalent)} en oro según la tasa de compra.</small>
              <small className={focAffordable ? "" : "currency-shortfall"}>
                {!focEnabled
                  ? "El pago con FOC está desactivado temporalmente."
                  : focWallet
                    ? focAffordable
                      ? `Disponible: ${formatFoc(focWallet.balance, 2)} ${focName}`
                      : `Te faltan ${formatFoc(focMissing / 100, 2)} ${focName}.`
                    : "Consultando saldo FOC…"}
              </small>
            </span>
            <span className="currency-choice-price">
              <strong>{formatFoc(item.priceFoc, 2)} {focName}</strong>
              <small>precio en {focName}</small>
              {choice === "foc" && <Check size={17} className="currency-choice-check" aria-hidden="true" />}
            </span>
          </button>
        )}
      </div>

      {choice && selectedAffordable && (
        <div className="currency-selected-summary" role="status">
          <Check size={17} aria-hidden="true" />
          <span>
            Pagarás <strong>{choice === "gold" ? formatMoney(item.priceCopper) : `${formatFoc(item.priceFoc, 2)} ${focName}`}</strong>
            {" "}({choice === "gold" ? `equivalente a ${formatFoc(item.priceFoc, 2)} ${focName}` : `equivalente a ${formatMoney(focGoldEquivalent)}`}).
          </span>
        </div>
      )}
      {!choice && item.allowGold && item.allowFoc && (
        <p className="confirm-note">Elige una de las dos monedas para continuar. Solo se muestran habilitadas las que tu personaje o cartera pueden pagar.</p>
      )}
      <p className="confirm-note">La compra es definitiva y se valida en el servidor. El saldo se reserva al confirmar y se devuelve automáticamente si la entrega falla.</p>
    </ConfirmDialog>
  );
}
