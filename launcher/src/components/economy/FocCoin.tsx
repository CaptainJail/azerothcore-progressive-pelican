interface FocCoinProps {
  iconUrl: string | null;
  size?: number;
  className?: string;
}

/** Icono FOC configurable; si no hay PNG usa las letras FC decoradas. */
export function FocCoin({ iconUrl, size = 28, className = "" }: FocCoinProps) {
  if (iconUrl) {
    return <img className={`foc-coin-image ${className}`.trim()} src={iconUrl} width={size} height={size} alt="FOC" title="FOC" style={{ width: size, height: size }} />;
  }
  return (
    <span className={`foc-coin-fallback ${className}`.trim()} style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.34)) }} aria-label="FOC" title="FOC">
      <span>FC</span>
    </span>
  );
}
