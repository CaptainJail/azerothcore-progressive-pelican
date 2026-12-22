import { useId, type InputHTMLAttributes, type ReactNode } from "react";

interface FormFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  icon?: ReactNode;
  trailing?: ReactNode;
}

/** Campo de formulario con etiqueta, icono y control adicional opcional. */
export function FormField({ label, hint, icon, trailing, className = "", id, ...inputProps }: FormFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <div className={`field ${className}`.trim()}>
      <label className="field-label" htmlFor={inputId}>
        {label}
        {hint && <small>{hint}</small>}
      </label>
      <div className="field-control">
        {icon}
        <input id={inputId} {...inputProps} />
        {trailing}
      </div>
    </div>
  );
}
