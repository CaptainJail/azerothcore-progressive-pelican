import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";

interface FormFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string | null;
  icon?: ReactNode;
  trailing?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
}

/** Campo de formulario con etiqueta, icono, ayuda y error accesible. */
export function FormField({ label, hint, error, icon, trailing, className = "", id, inputRef, ...inputProps }: FormFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`field ${className}`.trim()}>
      <div className="field-label">
        <label htmlFor={inputId}>{label}</label>
        {hint && <small id={hintId}>{hint}</small>}
      </div>
      <div className={`field-control${error ? " has-error" : ""}`}>
        {icon}
        <input ref={inputRef} id={inputId} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...inputProps} />
        {trailing}
      </div>
      {error && <p className="field-error" id={errorId}>{error}</p>}
    </div>
  );
}
