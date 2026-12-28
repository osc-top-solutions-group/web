import type { NextRequest } from "next/server";

/** Tope del cuerpo de una petición de formulario. Muy por encima de lo que necesitan los campos válidos. */
const MAX_BODY_BYTES = 16 * 1024;

/** Resultado de `readJson`: en el fallo, `status` es el código HTTP que debe devolver la ruta. */
type ReadJsonResult =
  | { ok: true; body: unknown }
  | { ok: false; error: string; status: 400 | 413 };

/**
 * Lee y parsea el cuerpo JSON con tope de tamaño.
 *
 * El tope se aplica sobre los bytes RECIBIDOS, mientras llegan, y no solo sobre
 * `Content-Length`: una petición que no declara su tamaño (chunked) no la ve el
 * WAF, y `req.text()`/`req.json()` a secas materializan el cuerpo completo en
 * memoria antes de poder rechazarlo. Al pasar el tope se corta la lectura y la
 * ruta responde 413 (incidente de seguridad del 22-dic-2026).
 */
export async function readJson(req: NextRequest): Promise<ReadJsonResult> {
  const demasiadoGrande: ReadJsonResult = {
    ok: false,
    error: "Cuerpo de la petición demasiado grande",
    status: 413,
  };

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return demasiadoGrande;

  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    const reader = req.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => undefined);
          return demasiadoGrande;
        }
        chunks.push(value);
      }
    }
  } catch {
    return { ok: false, error: "No se pudo leer el cuerpo de la petición", status: 400 };
  }

  try {
    const raw = new TextDecoder().decode(Buffer.concat(chunks));
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, error: "Cuerpo de la petición inválido", status: 400 };
  }
}

/**
 * IP del cliente detrás del balanceador HTTPS global de GCP.
 *
 * El balanceador *añade* al final de `X-Forwarded-For`, dejando:
 *   `<valores-enviados-por-el-cliente>, <ip-real-del-cliente>, <ip-del-balanceador>`
 * La IP real es la **penúltima**. Tomar la primera sería leer un valor que el
 * cliente controla — y con eso se burla cualquier límite por IP.
 */
export function clientIp(req: NextRequest): string | null {
  const xff = req.headers.get("x-forwarded-for");
  if (!xff) return null;
  const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : (parts[0] ?? null);
}

/** Metadatos de origen que se guardan con el envío para investigar abuso. */
export function clientMeta(req: NextRequest) {
  return {
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
    referer: req.headers.get("referer")?.slice(0, 500) ?? null,
  };
}
