import type { ButtonHTMLAttributes, ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "quiet" | "icon";
  size?: "normal" | "small" | "large";
  loading?: boolean;
  icon?: ReactNode;
}

/** Botón del kit del launcher: primario ember, quiet oscuro, tamaños y estado de carga. */
export function Button({ variant = "primary", size = "normal", loading = false, icon, children, disabled, className = "", type = "button", ...rest }: ButtonProps) {
  const classes = ["btn", variant === "primary" ? "btn-primary" : variant === "quiet" ? "btn-quiet" : "btn-icon-quiet", size === "small" ? "btn-small" : size === "large" ? "btn-large" : "", className].filter(Boolean).join(" ");
  return (
    <button type={type} className={classes} disabled={disabled || loading} {...rest}>
      {loading ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}
