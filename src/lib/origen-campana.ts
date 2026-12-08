/*
  Origen de campaña de cada prospecto: de qué campaña, grupo de anuncio y
  palabra clave vino, con qué clic, en qué página aterrizó y cuándo.

  Es el único sistema de captura de origen del sitio. Absorbió al anterior
  (lib/gclid.ts, retirado), que guardaba solo el identificador de clic con otra
  ventana y otro modelo, y hacía que el correo se contradijera.

  Google Ads añade a cada clic un sufijo de URL final con los utm_* y, por el
  etiquetado automático, un identificador de clic: gclid, o gbraid / wbraid en
  clics de iOS sin gclid. Todo eso solo existe en la URL de entrada; aquí se
  guarda al aterrizar para que el modal lo mande aunque se envíe desde otra
  página, semanas después.

  Reglas:
  - Ventana de 90 días, la de conversión de Google Ads, contada desde la fecha
    del registro guardado: la del clic reportado o, si no hubo clic de Ads, la
    de la visita registrada. Navegar no la renueva.
  - Último clic: un clic nuevo de Google Ads reemplaza lo guardado y reinicia
    los 90 días, aunque lo anterior siga vigente. Recargar la misma URL del
    anuncio no es un clic nuevo: los parámetros son idénticos y se conservan
    los guardados con su fecha.
  - Una visita con utm de otra fuente (LinkedIn, un boletín) no borra una
    atribución de Ads vigente. Si no hay atribución de Ads guardada, sí se
    guarda: así no se pierde cuando es el único origen.
  - Sin parámetros no se toca nada; si no había nada guardado, se registran la
    página de entrada y la fecha, que el correo enseña siempre.
  - Lo vencido se borra en la siguiente carga de cualquier página.

  Solo localStorage, en el dominio del sitio: sin cookies ni servicios
  externos. Cada acceso va en try/catch, porque localStorage lanza en
  navegación privada y con el almacenamiento bloqueado. Para ese caso queda una
  copia en memoria del módulo, que sobrevive a la navegación de cliente dentro
  de la misma carga: el formulario se envía igual y reporta lo que se alcanzó a
  capturar.
*/

const CLAVE = "responsable:origen-campana";

/** Clave del sistema anterior (lib/gclid.ts). Se borra al cargar para no
 *  dejar datos huérfanos en los navegadores que ya la tenían. */
const CLAVE_RETIRADA = "responsable:clic-ads";

const VIGENCIA_MS = 90 * 24 * 60 * 60 * 1000;

/** Tope por valor: nada legítimo se acerca y evita guardar basura enorme. */
const MAX_VALOR = 300;

export const PARAMETROS_UTM = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_matchtype",
] as const;

/** En orden de preferencia: si la URL trae más de uno, se guarda solo el
 *  primero de esta lista. gclid es el que Google Ads acepta en más tipos de
 *  importación. */
export const IDENTIFICADORES_CLIC = ["gclid", "gbraid", "wbraid"] as const;

export type ParametroUtm = (typeof PARAMETROS_UTM)[number];
export type IdentificadorClic = (typeof IDENTIFICADORES_CLIC)[number];
export type ParametroCampana = ParametroUtm | IdentificadorClic;

const PARAMETROS_CAMPANA: readonly ParametroCampana[] = [
  ...PARAMETROS_UTM,
  ...IDENTIFICADORES_CLIC,
];

/** Como mucho uno de gclid / gbraid / wbraid. */
export type ParametrosCampana = Partial<Record<ParametroCampana, string>>;

/** Medios que, con utm_source=google, identifican tráfico pagado. El sufijo
 *  de la cuenta usa cpc; los demás cubren etiquetas manuales. */
const MEDIOS_DE_PAGO = new Set(["cpc", "ppc", "paid", "paidsearch", "paid_search"]);

/**
 * ¿Es un clic de Google Ads? Sí si trae cualquiera de los tres identificadores
 * de clic, o si fuente y medio son de tráfico pagado de Google. Lo usan la
 * captura y el endpoint, para que los dos clasifiquen igual.
 */
export function esGoogleAds(p: ParametrosCampana): boolean {
  if (IDENTIFICADORES_CLIC.some((id) => p[id])) return true;
  return (
    (p.utm_source ?? "").trim().toLowerCase() === "google" &&
    MEDIOS_DE_PAGO.has((p.utm_medium ?? "").trim().toLowerCase())
  );
}

type Registro = {
  parametros: ParametrosCampana;
  pagina_entrada: string;
  /** ISO 8601: fecha del clic de Ads reportado o de la visita registrada. */
  fecha_origen: string;
};

/**
 * Lo que viaja en el payload, campo por campo. Los parámetros que no venían
 * no aparecen como claves; las tres últimas van siempre.
 */
export type OrigenCampana = ParametrosCampana & {
  pagina_entrada: string;
  pagina_envio: string;
  fecha_origen: string;
};

let enMemoria: Registro | null = null;

/**
 * URLSearchParams ya decodifica una vez (%20 y + pasan a espacio). Algunos
 * sufijos llegan codificados dos veces (%2520): si tras la primera pasada
 * quedan secuencias %XX, se intenta una segunda. Si no es decodificable, se
 * queda como está.
 */
function decodificar(valor: string): string {
  let texto = valor;
  if (/%[0-9A-Fa-f]{2}/.test(texto)) {
    try {
      texto = decodeURIComponent(texto);
    } catch {
      /* Un % suelto: se deja tal cual. */
    }
  }
  return texto.trim().slice(0, MAX_VALOR);
}

/** Deja como mucho un identificador de clic, el preferido. */
function conUnSoloClic(p: ParametrosCampana): ParametrosCampana {
  const preferido = IDENTIFICADORES_CLIC.find((id) => p[id]);
  const limpio: ParametrosCampana = {};
  for (const clave of PARAMETROS_UTM) if (p[clave]) limpio[clave] = p[clave];
  if (preferido) limpio[preferido] = p[preferido];
  return limpio;
}

function parametrosEnUrl(): ParametrosCampana | null {
  const busqueda = new URLSearchParams(window.location.search);
  const encontrados: ParametrosCampana = {};
  for (const parametro of PARAMETROS_CAMPANA) {
    const bruto = busqueda.get(parametro);
    if (!bruto) continue;
    const valor = decodificar(bruto);
    if (valor) encontrados[parametro] = valor;
  }
  return Object.keys(encontrados).length > 0 ? conUnSoloClic(encontrados) : null;
}

function mismosParametros(a: ParametrosCampana, b: ParametrosCampana) {
  return PARAMETROS_CAMPANA.every((p) => (a[p] ?? "") === (b[p] ?? ""));
}

function vigente(registro: Registro | null): Registro | null {
  if (!registro) return null;
  const fecha = Date.parse(registro.fecha_origen);
  if (!Number.isFinite(fecha) || Date.now() - fecha > VIGENCIA_MS) return null;
  return registro;
}

/** El registro guardado si es legible y sigue vigente. Uno vencido, corrupto
 *  o con la forma de una versión anterior se borra para no volver a leerlo. */
function leerGuardado(): Registro | null {
  try {
    const bruto = window.localStorage.getItem(CLAVE);
    if (!bruto) return null;
    const dato = JSON.parse(bruto) as Partial<Registro>;
    const parametros: ParametrosCampana = {};
    if (typeof dato.parametros === "object" && dato.parametros !== null) {
      for (const p of PARAMETROS_CAMPANA) {
        const v = (dato.parametros as Record<string, unknown>)[p];
        if (typeof v === "string" && v) parametros[p] = v;
      }
    }
    const registro =
      typeof dato.pagina_entrada === "string" &&
      typeof dato.fecha_origen === "string"
        ? vigente({
            parametros: conUnSoloClic(parametros),
            pagina_entrada: dato.pagina_entrada,
            fecha_origen: dato.fecha_origen,
          })
        : null;
    if (!registro) window.localStorage.removeItem(CLAVE);
    return registro;
  } catch {
    return null;
  }
}

function guardar(registro: Registro) {
  enMemoria = registro;
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify(registro));
  } catch {
    /* Sin almacenamiento queda la copia en memoria de esta carga. */
  }
}

function borrarClaveRetirada() {
  try {
    window.localStorage.removeItem(CLAVE_RETIRADA);
  } catch {
    /* Sin almacenamiento no hay nada que borrar. */
  }
}

/**
 * Registra la visita actual según las reglas de la cabecera. Idempotente: se
 * puede llamar en cada cambio de ruta.
 */
export function capturarOrigenCampana() {
  if (typeof window === "undefined") return;
  borrarClaveRetirada();

  /* Leer lo guardado borra de paso lo vencido: así se limpia en cada carga. */
  const actual = leerGuardado() ?? vigente(enMemoria);
  const enUrl = parametrosEnUrl();
  const nuevo = (parametros: ParametrosCampana): Registro => ({
    parametros,
    pagina_entrada: window.location.href,
    fecha_origen: new Date().toISOString(),
  });

  if (enUrl) {
    /* Recarga de la misma URL: ni clic nuevo ni visita nueva. */
    if (actual && mismosParametros(actual.parametros, enUrl)) {
      enMemoria = actual;
      return;
    }
    /* Clic de Ads: último clic, reemplaza siempre. utm de otra fuente: solo
       si no hay una atribución de Ads vigente que borrar. */
    if (esGoogleAds(enUrl) || !actual || !esGoogleAds(actual.parametros)) {
      guardar(nuevo(enUrl));
    } else {
      enMemoria = actual;
    }
    return;
  }

  if (actual) {
    enMemoria = actual;
    return;
  }
  guardar(nuevo({}));
}

/**
 * El origen de campaña para el envío, con la página de envío leída en este
 * momento. Si por lo que sea aún no se había capturado nada, captura ahora.
 */
export function leerOrigenCampana(): OrigenCampana | null {
  if (typeof window === "undefined") return null;
  let registro = leerGuardado() ?? vigente(enMemoria);
  if (!registro) {
    capturarOrigenCampana();
    registro = vigente(enMemoria);
  }
  if (!registro) return null;
  return {
    ...registro.parametros,
    pagina_entrada: registro.pagina_entrada,
    pagina_envio: window.location.href,
    fecha_origen: registro.fecha_origen,
  };
}
