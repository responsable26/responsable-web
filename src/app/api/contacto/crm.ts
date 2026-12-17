/*
  Envío del lead al CRM de SCNDAL. Es independiente del correo: esta función
  nunca lanza, y lo que falle queda solo en el log.
*/

const LIMITE_MS = 7_000;

/**
 * Cuerpo que espera el CRM: plano, siempre con todas las claves y con cadena
 * vacía donde no hay dato. Del otro lado están mapeadas por nombre, así que
 * renombrar, quitar o agregar una exige cambiarlo también allá.
 */
export type LeadCrm = {
  nombre_completo: string;
  correo: string;
  telefono: string;
  compania: string;
  cargo: string;
  mensaje: string;
  /** Las tres páginas, solo la ruta. La de apertura puede ser "directo". */
  pagina_entrada: string;
  pagina_apertura: string;
  pagina_envio: string;
  punto_entrada: string;
  utm_campaign: string;
  utm_content: string;
  utm_term: string;
  /** Traducida: Exacta, Frase o Amplia. */
  utm_matchtype: string;
  utm_source: string;
  utm_medium: string;
  /** El identificador de clic, sea del tipo que sea; cuál es va en tipo_clic. */
  gclid: string;
  /** "gclid", "gbraid", "wbraid" o vacío. */
  tipo_clic: string;
  /** AAAA-MM-DD en hora del centro de México. */
  fecha_origen: string;
};

export async function enviarAlCrm(lead: LeadCrm): Promise<void> {
  const url = process.env.SCNDAL_CRM_WEBHOOK_URL?.trim();
  const secreto = process.env.SCNDAL_CRM_WEBHOOK_SECRET?.trim();
  if (!url || !secreto) {
    console.error(
      `[crm] lead no enviado: falta ${url ? "SCNDAL_CRM_WEBHOOK_SECRET" : "SCNDAL_CRM_WEBHOOK_URL"}`,
    );
    return;
  }

  /* En el log, solo el estado o el tipo de fallo: ni los datos de la persona,
     ni el secreto, ni la respuesta del CRM, que podría repetirlos. */
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secreto}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(lead),
      /* Seguir un 301/302 convertiría el POST en GET y un lead perdido podría
         parecer entregado. Así la redirección se registra como error. */
      redirect: "manual",
      signal: AbortSignal.timeout(LIMITE_MS),
    });
    if (!res.ok) {
      console.error(`[crm] lead rechazado: HTTP ${res.status}`);
      return;
    }
    console.info("[crm] lead entregado");
  } catch (e) {
    console.error(
      `[crm] lead no entregado: ${e instanceof Error ? e.name : "desconocido"}`,
    );
  }
}
