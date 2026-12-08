"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { capturarOrigenCampana } from "@/lib/origen-campana";

/**
 * Registra el origen de campaña (utm_*, gclid / gbraid / wbraid, página de
 * entrada y fecha) en cualquier página del sitio. Va en el layout raíz porque
 * la página de aterrizaje puede ser cualquiera y el formulario que lo necesita
 * se abre mucho después, desde otra ruta.
 *
 * Se reejecuta al cambiar de ruta para cubrir la navegación de cliente; las
 * reglas de reemplazo viven en lib/origen-campana.ts, así que reejecutarlo sin
 * parámetros nuevos no cambia nada. Se lee window.location y no
 * useSearchParams: ese hook obliga a envolver el árbol en <Suspense>.
 */
export function CapturaOrigenCampana() {
  const ruta = usePathname();
  useEffect(() => {
    capturarOrigenCampana();
  }, [ruta]);
  return null;
}
