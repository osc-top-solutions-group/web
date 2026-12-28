import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { envios, MODULOS } from "@/lib/firebase/server";
import { validateSuscripcion } from "@/lib/forms";
import { readJson, clientMeta } from "@/lib/request";

/** Código gRPC ALREADY_EXISTS — lo lanza `create()` cuando el documento ya está. */
const ALREADY_EXISTS = 6;

/**
 * POST /api/subscribe — alta en `formularios/web_suscriptores/envios/{email}`.
 *
 * El correo es el ID del documento, así que `create()` falla si ya existe:
 * la deduplicación es atómica en una sola escritura, sin la carrera que tiene
 * un "consultar y luego insertar".
 */
export async function POST(req: NextRequest) {
  const parsed = await readJson(req);
  if (!parsed.ok) return NextResponse.json({ message: parsed.error }, { status: parsed.status });

  const valid = validateSuscripcion(parsed.body);
  if (!valid.ok) return NextResponse.json({ message: "Email inválido" }, { status: 400 });

  const email = valid.value;

  try {
    await envios(MODULOS.suscriptores).doc(email).create({
      email,
      estado: "activo",
      origen: "web-corporativa",
      createdAt: FieldValue.serverTimestamp(),
      meta: clientMeta(req),
    });
    return NextResponse.json({ message: "Suscrito exitosamente" }, { status: 200 });
  } catch (err) {
    if ((err as { code?: number }).code === ALREADY_EXISTS) {
      return NextResponse.json({ message: "Este email ya está suscrito" }, { status: 409 });
    }
    console.error("[subscribe] error al escribir en Firestore:", err);
    return NextResponse.json({ message: "Error interno del servidor" }, { status: 500 });
  }
}
