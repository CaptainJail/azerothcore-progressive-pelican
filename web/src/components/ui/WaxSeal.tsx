interface WaxSealProps {
  label: string;
  tone?: "gold" | "red" | "green";
}

/** Sello de cera pequeño para estados destacados (en línea, cuenta verificada, etc.). */
export function WaxSeal({ label, tone = "red" }: WaxSealProps) {
  return <span className={`wax-seal wax-seal-${tone}`}>{label}</span>;
}
