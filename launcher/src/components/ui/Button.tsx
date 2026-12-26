import type { ButtonHTMLAttributes, ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

type ButtonVariant = "primary" | "quiet" | "icon" | "text";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  block?: boolean;
  icon?: ReactNode;
  trailing?: ReactNode;
  loading?: boolean;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "btn btn-primary",
  quiet: "btn btn-quiet",
  icon: "btn btn-icon-quiet",
  text: "text-link",
};

/** Botón reutilizable; cambia variante, icono, texto y comportamiento desde tus secciones. */
export function Button({ variant = "quiet", block = false, icon, trailing, loading = false, className = "", children, disabled, type = "button", ...rest }: ButtonProps) {
  const classes = [VARIANT_CLASS[variant], block ? "btn-wide" : "", className].filter(Boolean).join(" ");
  return (
    <button type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : icon}
      {children}
      {loading && <span className="sr-only">Cargando…</span>}
      {!loading && trailing}
    </button>
  );
}
