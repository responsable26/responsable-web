import type { OrigenContacto } from "@/components/formulario-contacto/formulario-contacto";

declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[];
  }
}

/**
 * Nombre del evento de conversión de cada formulario.
 *
 * El sitio no tiene página de gracias —la confirmación sustituye al formulario
 * en el sitio—, así que la conversión no se puede medir por visita a una URL y
 * hay que empujarla al dataLayer a mano. Cada superficie tiene su propio
 * evento, que es el nombre con el que se configura su disparador en GTM.
 */
export const EVENTO_FORMULARIO: Record<OrigenContacto, string> = {
  "modal-contacto": "envio_formulario_contacto",
  proveedores: "envio_formulario_proveedores",
  "trabaja-con-nosotros": "envio_formulario_trabaja",
};

/**
 * Desde dónde se abrió el modal de contacto. Son identificadores estables para
 * los informes: no dependen del texto del botón, que se repite en varios sitios,
 * y cambiarlos parte en dos la serie histórica en GA4.
 */
export type PuntoEntrada =
  | "header"
  | "footer"
  | "servicio_inicio"
  | "servicio_banda_final"
  | "universidad_inicio"
  | "universidad_banda_final"
  | "servicio_ficha"
  | "seccion_contacto"
  | "articulo_lateral"
  | "articulo_cuerpo"
  /** Llegada a /?contacto=1, por enlace o por el redirect de /contacto/. */
  | "enlace_contacto";

/**
 * Datos de una apertura del modal. Se fijan al abrir y acompañan sin cambios a
 * los eventos de envío y de error, para poder cruzar los pasos del embudo.
 */
export type AperturaContacto = {
  punto_entrada: PuntoEntrada;
  /** Ruta sin dominio ni parámetros, o PAGINA_DIRECTA. */
  pagina_apertura: string;
};

/** Se llegó a /?contacto=1 sin venir de otra página del sitio. */
export const PAGINA_DIRECTA = "directo";

const EVENTO_APERTURA = "apertura_formulario_contacto";
const EVENTO_ERROR = "error_formulario_contacto";

/** "validacion": campos rechazados, por el cliente o por el servidor.
 *  "servidor": el envío no se completó (500, 502 o red caída). */
export type TipoErrorContacto = "validacion" | "servidor";

function empujar(datos: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  /* Se inicializa por si el evento llega antes que GTM: el array guarda el
     empujón y el contenedor lo procesa al cargar. */
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push(datos);
}

/**
 * Página desde la que se pidió el formulario al llegar a /?contacto=1: la
 * anterior si es de este sitio —el referrer sobrevive al redirect de
 * /contacto/—, o PAGINA_DIRECTA si no la hay o es externa.
 *
 * Solo la ruta, nunca los parámetros: pueden traer datos personales o de
 * campaña que no deben viajar en el evento.
 */
export function paginaDeProcedencia(): string {
  const sinWww = (host: string) => host.replace(/^www\./, "");
  try {
    const anterior = new URL(document.referrer);
    return sinWww(anterior.host) === sinWww(window.location.host)
      ? anterior.pathname
      : PAGINA_DIRECTA;
  } catch {
    /* Referrer vacío. */
    return PAGINA_DIRECTA;
  }
}

/** Una llamada por cada apertura del modal. */
export function eventoContactoAbierto(apertura: AperturaContacto) {
  empujar({ event: EVENTO_APERTURA, ...apertura });
}

/** Un intento de envío del modal que no prosperó. */
export function eventoContactoError(
  tipo: TipoErrorContacto,
  apertura: AperturaContacto,
) {
  empujar({ event: EVENTO_ERROR, tipo_error: tipo, ...apertura });
}

/**
 * Empuja la conversión al dataLayer.
 *
 * Se llama solo cuando el servidor ha confirmado el envío, nunca al pulsar el
 * botón: un clic no es una conversión, y contarlo así inflaría la cifra con
 * todos los intentos que el servidor rechaza.
 *
 * Acompañan al evento de qué formulario salió —ya va en el nombre y se repite
 * en `formulario_origen` por compatibilidad y para depurar— y, solo en el
 * modal, los datos de su apertura. Nada de lo que escribió la persona —nombre, correo, teléfono,
 * mensaje— entra aquí: el
 * dataLayer viaja a Google y a cualquier etiqueta que el contenedor tenga
 * configurada, que no es un destino para datos personales.
 */
export function eventoFormularioEnviado(
  origen: OrigenContacto,
  apertura?: AperturaContacto,
) {
  empujar({
    event: EVENTO_FORMULARIO[origen],
    formulario_origen: origen,
    ...apertura,
  });
}
