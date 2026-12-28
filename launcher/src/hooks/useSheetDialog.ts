import { useEffect, useRef, useState } from "react";

function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.offsetParent !== null);
}

/**
 * Convierte un panel lateral en hoja modal (<=1120px): atrapa el foco, cierra con Escape,
 * bloquea el scroll de fondo y devuelve el foco al elemento anterior al cerrar.
 */
export function useSheetDialog(open: boolean, onClose: () => void) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const [isSheet, setIsSheet] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1120px)");
    const sync = () => setIsSheet(open && query.matches);
    sync();
    query.addEventListener?.("change", sync);
    return () => query.removeEventListener?.("change", sync);
  }, [open]);

  useEffect(() => {
    if (!isSheet) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheet.setAttribute("tabindex", "-1");
    const focusTimer = window.setTimeout(() => {
      const focusable = getFocusable(sheet);
      (focusable[0] ?? sheet).focus?.();
    }, 30);
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = getFocusable(sheet!);
      if (focusable.length === 0) {
        event.preventDefault();
        sheet!.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !sheet!.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [isSheet]);

  return { sheetRef, isSheet };
}
