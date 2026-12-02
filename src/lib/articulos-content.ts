import { readFile } from "node:fs/promises";
import path from "node:path";

/** Bloque de HTML ya saneado del export de WordPress. */
export type ArticuloBlockHtml = { t: "html"; html: string };
/** Galería de WordPress convertida a grid; se pinta con next/image. */
export type ArticuloBlockGallery = {
  t: "gallery";
  images: { src: string; w: number; h: number; alt: string }[];
};
/** Embed de YouTube (bloque legacy o shortcode del tema antiguo). */
export type ArticuloBlockYoutube = { t: "youtube"; id: string };
/** Botón que abre el modal de contacto sin sacar al lector de la nota. */
export type ArticuloBlockCta = { t: "cta"; boton: string };
/**
 * Imagen editorial dentro del cuerpo (p. ej. la matriz de la pilar de doble
 * materialidad). Con `src` en null el bloque no pinta nada: es el hueco ya
 * colocado para cuando diseño entregue la imagen; basta con rellenar src, w y h.
 */
export type ArticuloBlockImagen = {
  t: "imagen";
  id: string;
  src: string | null;
  w: number | null;
  h: number | null;
  alt: string;
};

export type ArticuloBlock =
  | ArticuloBlockHtml
  | ArticuloBlockGallery
  | ArticuloBlockYoutube
  | ArticuloBlockCta
  | ArticuloBlockImagen;

/**
 * Pregunta frecuente para el FAQPage. Pregunta y respuesta son el texto plano
 * exacto de lo que se ve en la nota (sin etiquetas): si no coinciden, Google
 * descarta el marcado.
 */
export type ArticuloFaq = { pregunta: string; respuesta: string };

type ArticuloArchivo = { blocks: ArticuloBlock[]; faq?: ArticuloFaq[] };

async function leer(slug: string): Promise<ArticuloArchivo> {
  const file = path.join(process.cwd(), "src/content/articulos", `${slug}.json`);
  return JSON.parse(await readFile(file, "utf8")) as ArticuloArchivo;
}

/**
 * Lee el contenido de una nota. Solo se llama desde componentes de servidor
 * durante el prerenderizado (todas las notas son estáticas vía
 * generateStaticParams), así que el fs se toca en build, nunca en runtime.
 */
export async function getArticuloBlocks(slug: string): Promise<ArticuloBlock[]> {
  return (await leer(slug)).blocks;
}

/** Preguntas frecuentes declaradas en el JSON de la nota; [] si no tiene. */
export async function getArticuloFaq(slug: string): Promise<ArticuloFaq[]> {
  return (await leer(slug)).faq ?? [];
}
