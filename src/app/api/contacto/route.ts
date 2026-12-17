import { after } from "next/server";
import { Resend } from "resend";
import {
  correoHtml,
  correoTexto,
  type BloqueOrigenCampana,
  type LineaCorreo,
} from "./correo";
import { enviarAlCrm, type LeadCrm } from "./crm";
import {
  esGoogleAds,
  IDENTIFICADORES_CLIC,
  type ParametrosCampana,
} from "@/lib/origen-campana";

/*
  Endpoint de los tres formularios del sitio. Las tres superficies —el modal de
  contacto, /proveedores/ y /trabaja-con-nosotros/— montan el mismo
  FormularioContacto y envían siempre el objeto de valores completo, con los
  campos que esa superficie no pinta en cadena vacía, más un campo `origen` que
  dice de cuál de las tres viene (OrigenContacto, en formulario-contacto.tsx).

  Ese campo es la única fuente de la clasificación. Antes se deducía del juego
  de campos y era frágil de dos maneras: cambiar los campos de una superficie
  rompía la clasificación sin que nada fallara, y un envío de proveedores sin
  teléfono acababa clasificado como solicitud de trabajo. Un origen ausente o
  desconocido se rechaza con 400 en vez de adivinarlo.

  El contrato con el cliente es solo el código de estado: formulario-contacto.tsx
  hace `if (!res.ok) throw` y no mira el cuerpo. 200 es éxito, cualquier otro
  código enciende su estado de error. Por eso el cuerpo JSON que se devuelve es
  para depuración, no para la interfaz.
*/

export const runtime = "nodejs";

/* Dominio verificado en Resend, con DKIM/SPF/MX en la zona. El remitente no es
   configurable por entorno a propósito: cambiarlo exige verificar el dominio
   nuevo en Resend, así que no es un ajuste de despliegue. */
const REMITENTE = "ResponSable <web@mail.responsable.net>";

const CAMPOS_TEXTO = [
  "nombre",
  "apellido",
  "correo",
  "telefono",
  "compania",
  "cargo",
  "cv",
  "mensaje",
] as const;

type CampoTexto = (typeof CAMPOS_TEXTO)[number];

const ETIQUETAS: Record<CampoTexto, string> = {
  nombre: "Nombre",
  apellido: "Apellido",
  correo: "Correo electrónico",
  telefono: "Teléfono",
  compania: "Compañía",
  cargo: "Cargo",
  cv: "CV o perfil profesional",
  mensaje: "Mensaje",
};

/* Las claves son los valores de OrigenContacto que manda el cliente. Los
   obligatorios de cada superficie replican los `obligatorio: true` que declara
   su CAMPOS. Se validan aquí de nuevo porque la validación del navegador es
   una comodidad, no una garantía: el endpoint es público y recibe lo que le
   manden. */
const SUPERFICIES = {
  "modal-contacto": {
    asunto: "Contacto desde el sitio",
    /* Cómo se nombra la superficie en el correo. La clave interna se sigue
       usando en el código; esto es solo lo que lee quien recibe el correo. */
    nombre: "Contacto (ventana emergente del sitio)",
    obligatorios: ["nombre", "apellido", "correo", "telefono", "compania"],
  },
  proveedores: {
    asunto: "Propuesta de proveedor",
    nombre: "Proveedores",
    obligatorios: ["nombre", "correo", "telefono"],
  },
  "trabaja-con-nosotros": {
    asunto: "Solicitud de trabajo",
    nombre: "Trabaje con nosotros",
    obligatorios: ["nombre", "correo"],
  },
} satisfies Record<
  string,
  { asunto: string; nombre: string; obligatorios: readonly CampoTexto[] }
>;

type Superficie = keyof typeof SUPERFICIES;

/* Contexto de navegación que manda el cliente (ver contextoNavegacion en
   formulario-contacto.tsx). Son datos de rastreo, no del formulario: si no
   vienen, el correo simplemente no enseña esa línea. */
const CONTEXTO = {
  pagina: "Página",
  /* document.referrer: el sitio externo desde el que llegó el visitante
     (Google, LinkedIn, un boletín). No es la página de entrada del sitio, que
     va en el bloque de origen de campaña; la etiqueta lo dice para que no se
     confundan. */
  referrer: "Sitio externo de procedencia",
} as const;

type ClaveContexto = keyof typeof CONTEXTO;

/* Tope de longitud de lo que llega del cliente. Nada legítimo se acerca a
   estos valores y evita que un envío hostil infle el correo. */
const MAX_CONTEXTO = 500;

/* Los identificadores de clic de Google Ads son base64 web-safe. Lo que no
   encaje no se puede importar como conversión, así que se descarta en vez de
   pasarlo al correo. */
const FORMATO_CLIC_ADS = /^[A-Za-z0-9_-]{1,200}$/;

/* ── Origen de campaña ────────────────────────────────────────────────────
   Llega como objeto `atribucion` desde el modal (ver lib/origen-campana.ts):
   utm_*, como mucho uno de gclid / gbraid / wbraid, página de entrada, página
   de envío y fecha del clic reportado, ya decodificados en el navegador. Aquí
   solo se sanea —el endpoint es público— y se convierte en líneas legibles
   para el correo. Si no viene o no es un objeto, el correo no lleva el bloque.
   La clasificación como Google Ads es la misma función que usa la captura. */

const MAX_PARAMETRO = 300;
const MAX_URL = 2000;

/** Texto plano de una línea: sin caracteres de control y con tope. */
function textoLimpio(valor: unknown, max: number): string {
  if (typeof valor !== "string") return "";
  return valor.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, max);
}

/**
 * La página, legible: solo origen y ruta, sin parámetros ni ancla, o cadena
 * vacía si no es una URL http(s).
 *
 * Los parámetros (utm_*, gclid, el contacto=1 del redirect de /contacto/)
 * siguen viajando completos en el payload; aquí se quitan solo de lo que se
 * pinta, porque esa cadena es ilegible y repite lo que el bloque ya enseña en
 * sus propias líneas.
 */
function paginaLegible(valor: unknown): string {
  const texto = textoLimpio(valor, MAX_URL);
  if (!/^https?:\/\//i.test(texto)) return "";
  try {
    const url = new URL(texto);
    const ruta = `${url.origin}${url.pathname}`;
    try {
      return decodeURI(ruta);
    } catch {
      return ruta;
    }
  } catch {
    return "";
  }
}

/** Solo la ruta de la página, con el mismo saneado que el correo. */
function rutaDePagina(valor: unknown): string {
  const pagina = paginaLegible(valor);
  return pagina ? pagina.replace(/^https?:\/\/[^/]+/i, "") : "";
}

/* Valores de {matchtype} en el sufijo de Google Ads, y sus nombres largos por
   si la cuenta los manda escritos. Uno desconocido se enseña tal cual. */
const CONCORDANCIAS: Record<string, string> = {
  e: "Exacta",
  exact: "Exacta",
  p: "Frase",
  phrase: "Frase",
  b: "Amplia",
  broad: "Amplia",
};

const FORMATO_FECHA = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "America/Mexico_City",
});

/** La fecha, o null si no es creíble (inválida o en el futuro). */
function fechaCreible(valor: unknown): Date | null {
  const ms = Date.parse(textoLimpio(valor, 64));
  if (!Number.isFinite(ms) || ms > Date.now() + 24 * 60 * 60 * 1000) return null;
  return new Date(ms);
}

/** Fecha legible en hora del centro de México, o vacía. */
function fechaLegible(valor: unknown): string {
  const fecha = fechaCreible(valor);
  return fecha
    ? `${FORMATO_FECHA.format(fecha)} (hora del centro de México)`
    : "";
}

const PARTES_DIA = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "America/Mexico_City",
});

/** AAAA-MM-DD en hora del centro de México, o vacía. El día puede no coincidir
 *  con el de la marca en UTC. */
function diaEnMexico(valor: unknown): string {
  const fecha = fechaCreible(valor);
  if (!fecha) return "";
  const partes = Object.fromEntries(
    PARTES_DIA.formatToParts(fecha).map((x) => [x.type, x.value]),
  );
  return `${partes.year}-${partes.month}-${partes.day}`;
}

/** Los parámetros de campaña ya saneados. Los comparten el correo y el CRM
 *  para que nunca se contradigan. */
function leerParametros(a: Record<string, unknown>) {
  const p: ParametrosCampana = {
    utm_source: textoLimpio(a.utm_source, MAX_PARAMETRO),
    utm_medium: textoLimpio(a.utm_medium, MAX_PARAMETRO),
    utm_campaign: textoLimpio(a.utm_campaign, MAX_PARAMETRO),
    utm_content: textoLimpio(a.utm_content, MAX_PARAMETRO),
    utm_term: textoLimpio(a.utm_term, MAX_PARAMETRO),
    utm_matchtype: textoLimpio(a.utm_matchtype, MAX_PARAMETRO),
  };
  /* El primero válido en orden de preferencia; un identificador con formato
     imposible se descarta en vez de pasarlo al correo. */
  const clic = IDENTIFICADORES_CLIC.map((id) => ({
    id,
    valor: textoLimpio(a[id], MAX_PARAMETRO),
  })).find((c) => FORMATO_CLIC_ADS.test(c.valor));
  if (clic) p[clic.id] = clic.valor;

  const concordanciaBruta = p.utm_matchtype ?? "";
  const concordancia =
    CONCORDANCIAS[concordanciaBruta.toLowerCase()] ?? concordanciaBruta;
  return { p, clic, concordancia };
}

function bloqueOrigenCampana(valor: unknown): BloqueOrigenCampana | null {
  if (typeof valor !== "object" || valor === null) return null;
  const a = valor as Record<string, unknown>;
  const { p, clic, concordancia } = leerParametros(a);
  const hayUtm = Boolean(p.utm_source || p.utm_medium || p.utm_campaign);
  const deAds = esGoogleAds(p);

  const lineas: LineaCorreo[] = [
    { etiqueta: "Campaña", valor: p.utm_campaign ?? "" },
    { etiqueta: "Grupo de anuncio", valor: p.utm_content ?? "" },
    { etiqueta: "Palabra clave buscada", valor: p.utm_term ?? "" },
    { etiqueta: "Tipo de concordancia", valor: concordancia },
    {
      etiqueta: "Fuente y medio",
      valor: [p.utm_source, p.utm_medium].filter(Boolean).join(" / "),
    },
    {
      etiqueta: clic ? `Identificador de clic (${clic.id})` : "",
      valor: clic?.valor ?? "",
    },
    { etiqueta: "Página de entrada", valor: paginaLegible(a.pagina_entrada) },
    { etiqueta: "Página de envío", valor: paginaLegible(a.pagina_envio) },
    {
      etiqueta: deAds
        ? "Fecha del clic en el anuncio"
        : hayUtm
          ? "Fecha de la visita"
          : "Fecha de la primera visita",
      valor: fechaLegible(a.fecha_origen),
    },
    /* Sin valor no hay línea: nunca un hueco, "undefined" ni "null". */
  ].filter((l) => l.valor);

  if (lineas.length === 0) return null;
  return {
    aviso: deAds ? null : "Esta visita no llegó desde una campaña de Google Ads.",
    lineas,
  };
}

/** El lead con la forma exacta que espera el CRM (ver LeadCrm en crm.ts). */
function leadParaCrm(
  valores: Record<CampoTexto, string>,
  bruto: Record<string, unknown>,
): LeadCrm {
  const a =
    typeof bruto.atribucion === "object" && bruto.atribucion !== null
      ? (bruto.atribucion as Record<string, unknown>)
      : {};
  const { p, clic, concordancia } = leerParametros(a);
  return {
    nombre_completo: `${valores.nombre} ${valores.apellido}`.trim(),
    correo: valores.correo,
    telefono: valores.telefono,
    compania: valores.compania,
    cargo: valores.cargo,
    mensaje: valores.mensaje,
    pagina_entrada: rutaDePagina(a.pagina_entrada),
    /* Ya llega como ruta, o "directo" (ver lib/gtm.ts). */
    pagina_apertura: textoLimpio(bruto.pagina_apertura, MAX_URL),
    pagina_envio: rutaDePagina(a.pagina_envio),
    punto_entrada: textoLimpio(bruto.punto_entrada, MAX_PARAMETRO),
    utm_campaign: p.utm_campaign ?? "",
    utm_content: p.utm_content ?? "",
    utm_term: p.utm_term ?? "",
    utm_matchtype: concordancia,
    utm_source: p.utm_source ?? "",
    utm_medium: p.utm_medium ?? "",
    gclid: clic?.valor ?? "",
    tipo_clic: clic?.id ?? "",
    fecha_origen: diaEnMexico(a.fecha_origen),
  };
}

/** ¿Las dos URL son del mismo sitio? Ignora el www. Si alguna no se puede
 *  leer, responde que no. */
function mismoSitio(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  try {
    const host = (u: string) => new URL(u).hostname.replace(/^www\./, "");
    return host(a) === host(b);
  } catch {
    return false;
  }
}

function esSuperficie(valor: unknown): valor is Superficie {
  return typeof valor === "string" && valor in SUPERFICIES;
}

const FORMATO_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lista de direcciones separadas por coma tal como viven en el entorno. */
function listaDeCorreos(valor: string | undefined): string[] {
  return (valor ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

/**
 * Configuración de entorno, o un error que dice exactamente qué falta.
 *
 * No hay valores por defecto ni direcciones escritas en el código: sin las
 * variables el endpoint no puede funcionar, y es mejor un 500 registrado que
 * un envío silencioso a un buzón equivocado.
 */
function leerEntorno():
  | { ok: true; apiKey: string; para: string[]; copia: string[] }
  | { ok: false; motivo: string } {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return { ok: false, motivo: "falta RESEND_API_KEY" };

  const para = listaDeCorreos(process.env.CONTACTO_DESTINATARIOS);
  if (para.length === 0) {
    return { ok: false, motivo: "falta CONTACTO_DESTINATARIOS o está vacía" };
  }

  /* CONTACTO_COPIA sí puede no estar: una lista de copia vacía es una
     configuración válida, no un fallo. Lo que no se admite es que traiga
     basura, que Resend rechazaría el envío entero. */
  const copia = listaDeCorreos(process.env.CONTACTO_COPIA);

  const invalidas = [...para, ...copia].filter((c) => !FORMATO_CORREO.test(c));
  if (invalidas.length > 0) {
    return {
      ok: false,
      motivo: `${invalidas.length} dirección(es) con formato inválido en CONTACTO_DESTINATARIOS/CONTACTO_COPIA`,
    };
  }

  return { ok: true, apiKey, para, copia };
}

/** Solo los campos con contenido: los que esa superficie no pinta llegan
 *  vacíos y no aportan nada al correo. El mensaje va aparte, en su propio
 *  bloque destacado de la plantilla. */
function lineasDatos(v: Record<CampoTexto, string>): LineaCorreo[] {
  return CAMPOS_TEXTO.filter((c) => c !== "mensaje" && v[c]).map((c) => ({
    etiqueta: ETIQUETAS[c],
    valor: v[c],
  }));
}

export async function POST(request: Request) {
  let datos: unknown;
  try {
    datos = await request.json();
  } catch {
    return Response.json({ error: "cuerpo no es JSON" }, { status: 400 });
  }
  if (typeof datos !== "object" || datos === null) {
    return Response.json({ error: "cuerpo no es un objeto" }, { status: 400 });
  }
  const bruto = datos as Record<string, unknown>;

  /* Todo lo que no sea cadena se descarta a cadena vacía en vez de rechazar el
     envío: lo que importa es que los obligatorios tengan contenido, y un campo
     con un tipo raro es exactamente igual de inútil que uno ausente. */
  const valores = Object.fromEntries(
    CAMPOS_TEXTO.map((c) => [
      c,
      typeof bruto[c] === "string" ? bruto[c].trim() : "",
    ]),
  ) as Record<CampoTexto, string>;

  /*
    Honeypot. El campo se pinta fuera de pantalla y sin etiqueta visible, así
    que una persona no lo rellena nunca y un bot que rellena todo, sí. Se
    responde 200 y no se envía nada: un 400 le diría al bot que ha sido
    detectado y le invitaría a reintentar sin ese campo.
  */
  if (typeof bruto.hp === "string" && bruto.hp.trim()) {
    return Response.json({ ok: true }, { status: 200 });
  }

  /* El origen se comprueba antes que los campos porque es lo que decide cuáles
     son obligatorios: sin él no hay contra qué validar. */
  if (!esSuperficie(bruto.origen)) {
    console.warn("[contacto] envío rechazado: origen ausente o no reconocido");
    return Response.json({ error: "origen inválido" }, { status: 400 });
  }
  const superficie = bruto.origen;
  const { asunto, nombre: nombreSuperficie, obligatorios } =
    SUPERFICIES[superficie];

  /* string[] y no el tipo estrecho de `obligatorios`: a la lista se suman
     también "correo" por formato y "consiento", que no es un campo de texto. */
  const faltan: string[] = obligatorios.filter((c) => !valores[c]);
  if (!FORMATO_CORREO.test(valores.correo)) faltan.push("correo");
  /* El consentimiento va en las tres superficies y es siempre obligatorio.
     Tiene que ser exactamente true: un "true" de texto o un 1 no son una
     casilla marcada por una persona. */
  if (bruto.consiento !== true) faltan.push("consiento");

  if (faltan.length > 0) {
    /* Se registran los nombres de los campos, nunca su contenido. */
    console.warn(
      `[contacto] envío rechazado (${superficie}): campos inválidos → ${[...new Set(faltan)].join(", ")}`,
    );
    return Response.json(
      { error: "campos inválidos", campos: [...new Set(faltan)] },
      { status: 400 },
    );
  }

  /* Solo el modal es un formulario de prospectos. Se programa aquí, antes de
     todo lo del correo, para que un fallo de uno no arrastre al otro; y con
     after() corre al terminar la respuesta, así que un CRM lento no hace
     esperar a la persona. */
  if (superficie === "modal-contacto") {
    const lead = leadParaCrm(valores, bruto);
    after(() => enviarAlCrm(lead));
  }

  const entorno = leerEntorno();
  if (!entorno.ok) {
    console.error(`[contacto] configuración incompleta: ${entorno.motivo}`);
    return Response.json({ error: "configuración" }, { status: 500 });
  }

  /* Solo en el modal llega `atribucion`; su bloque trae ya la página de
     envío, así que la línea "Página" del bloque técnico se omite para no
     repetirla. En /proveedores/ y /trabaja-con-nosotros/, que no mandan
     atribución, sigue siendo la única referencia a la página. */
  const origenCampana = bloqueOrigenCampana(bruto.atribucion);

  /* El formulario del que viene encabeza el bloque técnico: es el dato que
     dice qué superficie se usó, distinto de la página en la que estaba el
     visitante —el modal se abre desde cualquier ruta—. */
  const tecnicos: LineaCorreo[] = [
    { etiqueta: "Formulario", valor: nombreSuperficie },
    ...(Object.keys(CONTEXTO) as ClaveContexto[])
      .filter((clave) => !(origenCampana && clave === "pagina"))
      /* Un referrer del propio sitio (tras una carga completa entre páginas
         internas) no es una procedencia externa: con la etiqueta nueva se
         leería como algo que no es, así que no se pinta. */
      .filter(
        (clave) =>
          !(
            clave === "referrer" &&
            mismoSitio(bruto.referrer, bruto.pagina)
          ),
      )
      .map((clave) => ({
        etiqueta: CONTEXTO[clave],
        valor:
          typeof bruto[clave] === "string"
            ? bruto[clave].trim().slice(0, MAX_CONTEXTO)
            : "",
      }))
      /* Sin valor no se pinta la línea: una etiqueta con el hueco vacío se lee
         como un fallo del correo y no como un dato que no había. */
      .filter((linea) => linea.valor),
  ];

  const contenido = {
    asunto,
    datos: lineasDatos(valores),
    mensaje: valores.mensaje,
    origenCampana,
    tecnicos,
  };
  const quien = valores.apellido
    ? `${valores.nombre} ${valores.apellido}`
    : valores.nombre;

  try {
    const { error } = await new Resend(entorno.apiKey).emails.send({
      from: REMITENTE,
      to: entorno.para,
      ...(entorno.copia.length > 0 ? { cc: entorno.copia } : {}),
      /* Responder al correo lleva directamente a quien escribió, sin tener que
         copiar la dirección del cuerpo. */
      replyTo: valores.correo,
      subject: `${asunto} — ${quien}`,
      /* Las dos versiones en el mismo envío: Resend las monta como
         multipart/alternative y cada cliente elige la que sepa pintar. */
      text: correoTexto(contenido),
      html: correoHtml(contenido),
    });

    if (error) {
      /* El error de Resend trae nombre y mensaje del fallo (dominio no
         verificado, clave inválida, destinatario rechazado); no trae el
         contenido del correo. */
      console.error(`[contacto] Resend rechazó el envío: ${error.name}`);
      return Response.json({ error: "envío" }, { status: 502 });
    }
  } catch (e) {
    console.error(
      `[contacto] fallo de red contra Resend: ${e instanceof Error ? e.name : "desconocido"}`,
    );
    return Response.json({ error: "envío" }, { status: 502 });
  }

  /* Ni aquí ni en ningún punto anterior se registra el contenido del mensaje ni
     los datos de quien lo envía: la traza dice qué superficie y si salió, nada
     más. */
  console.info(`[contacto] envío entregado a Resend (${superficie})`);
  return Response.json({ ok: true }, { status: 200 });
}
