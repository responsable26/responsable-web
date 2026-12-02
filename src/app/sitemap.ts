import type { MetadataRoute } from "next";
import { ARTICULOS } from "@/lib/articulos";
import { CASOS_PUBLICOS } from "@/lib/casos";
import { CONTENIDO_SERVICIOS } from "@/lib/contenido-servicios";

const BASE = "https://responsable.net";

/*
  Se genera desde ARTICULOS, no desde una lista escrita a mano: al añadir un
  artículo entra solo y no hay una segunda fuente que se quede desfasada.

  Las diez páginas de servicio de la ruta dinámica se generan igual, desde
  CONTENIDO_SERVICIOS. Estudio de Doble Materialidad se declara aparte porque
  tiene ruta estática propia y no vive en ese array; ya no hay ninguna página
  de servicio excluida.

  Los casos de éxito salen de CASOS_PUBLICOS, la misma lista que genera sus
  rutas: un caso marcado `sinValidar` no tiene página y tampoco entra aquí.

  Quedan fuera a propósito las páginas que llevan robots noindex —un sitemap
  que declara una URL excluida de indexación se contradice a sí mismo—:
  - /legal/ y sus dos hijas.
  - /proveedores/ y /trabaja-con-nosotros/, formularios de solicitud que no
    aportan a búsqueda.
  Cada una entra en cuanto se le retire el noindex, y no antes.

  lastmod solo donde hay una fecha real: los artículos, con su fecha de
  publicación, y /recursos/, con la del artículo más reciente, que es cuando
  cambia el índice. El resto de páginas no lo declara: no hay una fecha real de
  modificación que dar, y la del build cambiaba en cada despliegue aunque la
  página no cambiara, que es justo lo que enseña a Google a ignorar el campo.

  Las prioridades no se inflan: son relativas dentro del propio sitio y no
  aportan nada si todas valen 1. La Home encabeza, los servicios van justo
  debajo —son las páginas comerciales del sitio—, después el índice de casos
  y el Centro de Recursos, que es el índice de artículos, luego las fichas de caso y las dos páginas
  institucionales, y por último los artículos.
*/
export default function sitemap(): MetadataRoute.Sitemap {
  const masReciente = ARTICULOS.reduce(
    (max, a) => (a.fecha > max ? a.fecha : max),
    ARTICULOS[0].fecha,
  );

  return [
    {
      url: `${BASE}/`,
      changeFrequency: "monthly",
      priority: 1,
    },
    {
      url: `${BASE}/servicio/`,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    ...CONTENIDO_SERVICIOS.map((servicio) => ({
      url: `${BASE}/servicio/${servicio.slug}/`,
      // No hay fecha en los documentos: la del build es lo más honesto que se
      // puede declarar sin inventarla.
      changeFrequency: "monthly" as const,
      priority: 0.9,
    })),
    {
      // Fuera del map porque tiene ruta estática propia y no está en
      // CONTENIDO_SERVICIOS, pero es una página de servicio más.
      url: `${BASE}/servicio/estudio-doble-materialidad/`,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      // Mismo caso que Doble Materialidad: ruta estática propia.
      url: `${BASE}/servicio/universidad-responsable/`,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      url: `${BASE}/casos-de-exito/`,
      changeFrequency: "monthly",
      priority: 0.8,
    },
    ...CASOS_PUBLICOS.map((caso) => ({
      url: `${BASE}/casos-de-exito/${caso.slug}/`,
      // Los casos no llevan fecha: la del build, como en los servicios.
      changeFrequency: "yearly" as const,
      priority: 0.7,
    })),
    {
      url: `${BASE}/nosotros/`,
      changeFrequency: "yearly",
      priority: 0.7,
    },
    {
      // El índice de artículos: cambia cada vez que se publica uno, de ahí
      // que su lastModified sea la fecha del más reciente. /recursos/articulos/
      // ya no está: redirige aquí.
      url: `${BASE}/recursos/`,
      lastModified: new Date(masReciente),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    ...ARTICULOS.map((articulo) => ({
      url: `${BASE}/recursos/articulos/${articulo.slug}/`,
      // Fecha real del artículo, no la del build: la de su última
      // actualización editorial si la tiene, si no la de publicación.
      lastModified: new Date(articulo.fechaActualizacion ?? articulo.fecha),
      changeFrequency: "yearly" as const,
      priority: 0.6,
    })),
  ];
}
