"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { AlertCircle, ArrowRight, Loader2, RotateCcw, Send, X } from "lucide-react";
import { EVENTO_ABRIR_NOVA } from "./AbrirNova";
import { DeclaracionDatos, EnlacePoliticaDatos, usePoliticaDatos } from "@/components/ui/EnlacePoliticaDatos";

/**
 * Widget del asistente virtual OSC (Fase 1), con el diseño de la mascota robot:
 * paleta azul/violeta con borde neón, botón flotante con la mascota y una
 * burbuja de invitación ("¿Tienes una pregunta? Estoy aquí para ayudarte.").
 *
 * Habla con el orquestador (`agente-orchestrator-api`, proyecto GCP
 * agente-ai-511121) por ruta relativa `/agente-api/chat`; `proxy.ts` la reenvía
 * en tiempo de ejecución al origen definido en AGENTE_API_ORIGIN, así que el
 * navegador nunca cambia de origen: sin CORS ni cambios de CSP. Nunca se usa una
 * URL `*.run.app`.
 *
 * El `session_id` lo genera el servidor y se conserva en sessionStorage: la
 * conversación sobrevive a la navegación entre páginas pero no a cerrar la
 * pestaña. "Nueva conversación" lo descarta.
 *
 * Política de tratamiento de datos: cuando la conversación va hacia una solicitud,
 * el orquestador responde `requiere_aceptacion` y aquí aparece la casilla de la
 * política vigente (la misma de los formularios). Sin marcarla NOVA no recibe datos
 * ni radica; la aceptación se registra por /api/nova/aceptacion, no por el texto del chat.
 *
 * No hay operadores humanos: el asistente informa con la base de conocimiento
 * o radica la solicitud en la Mesa de Servicios (ESM) y devuelve el radicado.
 * Las correcciones posteriores van al mismo ticket.
 */

type Turno = { rol: "usuario" | "agente"; texto: string };
type RespuestaChat = { session_id?: string; respuesta?: string; requiere_aceptacion?: boolean; error?: string; en_proceso?: boolean };

/* Recuperación automática: cada cuánto se reenvía un mensaje sin respuesta y hasta cuándo se insiste. */
const PAUSA_REENVIO_MS = 4000;
const ESPERA_MAXIMA_MS = 90_000;

/** Identificador del mensaje (UUID v4): permite reenviarlo sin que el servidor lo procese dos veces. */
function nuevoIdMensaje(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Enlaces que el chat vuelve clicables: rutas del propio sitio y dominios de OSC. Lo demás queda como texto. */
const HOSTS_ENLACE = ["osctopsolutionsgroup.com", "osctelecoms.com"];
function enlaceSeguro(href: string): { href: string; externo: boolean } | null {
  if (href.startsWith("/")) return href.startsWith("//") || href.startsWith("/\\") ? null : { href, externo: false };
  try {
    const u = new URL(href);
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (!HOSTS_ENLACE.some((d) => host === d || host.endsWith(`.${d}`))) return null;
    return { href: u.toString(), externo: host !== "osctopsolutionsgroup.com" && host !== "www.osctopsolutionsgroup.com" };
  } catch {
    return null;
  }
}

const SESSION_KEY = "agente-session-id";
const TEASER_KEY = "agente-teaser-visto";
const SALUDO =
  "¡Hola! Soy NOVA, el asistente virtual de OSC Top Solutions Group. Te acompaño a explorar nuestras soluciones especializadas en conectividad crítica, ciberseguridad y operaciones gestionadas (IT/OT). Cuéntame qué reto de infraestructura tienes, o si prefieres que derivemos tu caso directamente con nuestro equipo especialista. ¿En qué te apoyamos hoy?";

/* Paleta del diseño: azul profundo → violeta, con acento neón rosa/magenta. */
const GRADIENTE = "linear-gradient(135deg,#1E1BB8 0%,#5B2BE0 55%,#8A2BFF 100%)";
const BORDE_NEON = "0 0 0 2px rgba(236,72,255,0.55), 0 0 18px rgba(168,85,247,0.45)";
const AZUL_TEXTO = "#1E1BB8";

/** Convierte URLs y enlaces [texto](url) en <a>; el resto es texto plano. */
function renderTexto(texto: string) {
  const partes: React.ReactNode[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)|(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g;
  let ultimo = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    if (m.index > ultimo) partes.push(texto.slice(ultimo, m.index));
    const label = m[1] ?? m[3];
    const enlace = enlaceSeguro(m[2] ?? m[3]);
    ultimo = m.index + m[0].length;
    // Un enlace a un sitio ajeno (que el modelo pudo repetir de lo que escribió el visitante) no se vuelve clicable.
    if (!enlace) {
      partes.push(m[0]);
      continue;
    }
    const { href, externo } = enlace;
    partes.push(
      <a
        key={`${m.index}-${href}`}
        href={href}
        target={externo ? "_blank" : undefined}
        rel={externo ? "noopener noreferrer" : undefined}
        className="font-medium underline underline-offset-2"
        style={{ color: AZUL_TEXTO }}
      >
        {label}
      </a>,
    );
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}

export default function ChatWidget() {
  const pathname = usePathname();
  const politica = usePoliticaDatos();
  const [abierto, setAbierto] = useState(false);
  const [teaser, setTeaser] = useState(false);
  // La burbuja también se muestra mientras el puntero (o el foco) está sobre la mascota.
  const [sobreMascota, setSobreMascota] = useState(false);
  const [turnos, setTurnos] = useState<Turno[]>([{ rol: "agente", texto: SALUDO }]);
  const [mensaje, setMensaje] = useState("");
  const [estado, setEstado] = useState<"idle" | "enviando" | "error" | "cerrada">("idle");
  // Casilla de la política de datos: visible mientras NOVA la esté pidiendo.
  const [pideAceptacion, setPideAceptacion] = useState(false);
  const [casilla, setCasilla] = useState(false);
  const [aceptando, setAceptando] = useState(false);
  const [errorAceptacion, setErrorAceptacion] = useState<string | null>(null);
  // La respuesta tarda más de lo normal y el widget la sigue esperando (reenvío automático).
  const [demora, setDemora] = useState(false);
  // Último mensaje que quedó sin respuesta: lo reenvía el botón "Reintentar".
  const [fallido, setFallido] = useState<{ texto: string; idMensaje: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // El cuadro de texto crece con el contenido (hasta ~5 líneas) y vuelve a una
  // línea al vaciarse tras enviar.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [mensaje, abierto]);

  // La burbuja de invitación aparece sola a los pocos segundos, una vez por pestaña;
  // después vuelve a aparecer cada vez que el visitante pasa el puntero por la mascota.
  useEffect(() => {
    let visto = false;
    try {
      visto = sessionStorage.getItem(TEASER_KEY) === "1";
    } catch {
      /* ignorar */
    }
    if (visto) return;
    const t = setTimeout(() => setTeaser(true), 4000);
    return () => clearTimeout(t);
  }, []);

  const ocultarTeaser = () => {
    setTeaser(false);
    try {
      sessionStorage.setItem(TEASER_KEY, "1");
    } catch {
      /* ignorar */
    }
  };

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [turnos, abierto, estado, pideAceptacion]);

  useEffect(() => {
    if (abierto) inputRef.current?.focus();
  }, [abierto]);

  // Los botones "Conversar con NOVA" de las páginas abren este mismo chat (ver AbrirNova).
  useEffect(() => {
    const alPedirlo = () => {
      setTeaser(false);
      setAbierto(true);
    };
    window.addEventListener(EVENTO_ABRIR_NOVA, alPedirlo);
    return () => window.removeEventListener(EVENTO_ABRIR_NOVA, alPedirlo);
  }, []);

  const abrir = () => {
    ocultarTeaser();
    setAbierto(true);
  };

  const leerSesion = () => {
    try {
      return sessionStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  };
  const guardarSesion = (id: string) => {
    try {
      sessionStorage.setItem(SESSION_KEY, id);
    } catch {
      /* sessionStorage no disponible: la sesión vive solo en memoria del widget */
    }
  };
  const olvidarSesion = () => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignorar */
    }
  };

  const nuevaConversacion = () => {
    olvidarSesion();
    setTurnos([{ rol: "agente", texto: SALUDO }]);
    setEstado("idle");
    setMensaje("");
    setPideAceptacion(false);
    setCasilla(false);
    setErrorAceptacion(null);
    inputRef.current?.focus();
  };

  // La persona marcó la casilla y pulsó "Continuar": se registra la aceptación y NOVA retoma la solicitud.
  const aceptarPolitica = async () => {
    const sesion = leerSesion();
    if (!casilla || aceptando || !sesion) return;
    setAceptando(true);
    setErrorAceptacion(null);
    try {
      const res = await fetch("/api/nova/aceptacion", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ session_id: sesion, consentimiento: true, politicaSha256: politica?.sha256 }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.respuesta === "string") {
        setTurnos((t) => [...t, { rol: "agente", texto: data.respuesta }]);
        setPideAceptacion(false);
        setCasilla(false);
        inputRef.current?.focus();
      } else {
        setErrorAceptacion(typeof data.error === "string" ? data.error : "No pudimos registrar su aceptación. Intente de nuevo.");
      }
    } catch {
      setErrorAceptacion("No hay conexión con el servidor. Intente de nuevo.");
    }
    setAceptando(false);
  };

  /*
   * Envía un mensaje y espera su respuesta, recuperándose sola de los cortes: si la respuesta no llega (corte
   * de red, del balanceador o error del servidor), reenvía el MISMO mensaje con el mismo `id_mensaje`. El
   * orquestador no lo procesa dos veces: devuelve la respuesta ya calculada o avisa que sigue en proceso (202).
   * La persona no tiene que escribir nada para "destrabar" la conversación.
   */
  const pedirRespuesta = async (texto: string, idMensaje: string): Promise<{ tipo: "ok" | "cerrada" | "error"; data?: RespuestaChat }> => {
    const inicio = Date.now();
    let reinicios = 0;
    let reenviosSinSesion = 0;
    for (;;) {
      const sesion = leerSesion();
      let res: Response | null = null;
      let data: RespuestaChat = {};
      try {
        res = await fetch("/agente-api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            mensaje: texto,
            id_mensaje: idMensaje,
            pagina: pathname ?? undefined,
            ...(sesion ? { session_id: sesion } : {}),
          }),
        });
        data = (await res.json().catch(() => ({}))) as RespuestaChat;
      } catch {
        res = null;
      }

      if (res && res.status === 200 && typeof data.respuesta === "string") return { tipo: "ok", data };
      if (res && res.status === 400 && data.error === "Sesión no encontrada" && reinicios < 1) {
        // La conversación anterior venció: el mensaje abre una nueva, sin molestar a la persona.
        olvidarSesion();
        reinicios += 1;
        continue;
      }
      const muyRapido = res?.status === 429 && data.error === "Demasiado rápido";
      if (res && res.status === 429 && !muyRapido) {
        return typeof data.respuesta === "string" ? { tipo: "cerrada", data } : { tipo: "error" };
      }
      if (res && res.status >= 400 && res.status < 500 && !muyRapido) return { tipo: "error" };

      // 202 (sigue en proceso), 5xx, corte de red o "demasiado rápido": esperar y reenviar el mismo mensaje.
      if (Date.now() - inicio > ESPERA_MAXIMA_MS) return { tipo: "error" };
      // Sin sesión todavía (primer mensaje) el servidor no puede reconocer el reenvío: se reintenta una sola vez.
      if (!sesion && (reenviosSinSesion += 1) > 1) return { tipo: "error" };
      setDemora(true);
      await new Promise((r) => setTimeout(r, PAUSA_REENVIO_MS));
    }
  };

  const procesar = async (texto: string, idMensaje: string) => {
    setEstado("enviando");
    setDemora(false);
    setFallido(null);
    const r = await pedirRespuesta(texto, idMensaje);
    setDemora(false);
    if (r.tipo === "ok" && r.data) {
      if (r.data.session_id) guardarSesion(r.data.session_id);
      setTurnos((t) => [...t, { rol: "agente", texto: r.data!.respuesta as string }]);
      setPideAceptacion(r.data.requiere_aceptacion === true);
      if (r.data.requiere_aceptacion !== true) setCasilla(false);
      setEstado("idle");
    } else if (r.tipo === "cerrada" && r.data) {
      setTurnos((t) => [...t, { rol: "agente", texto: r.data!.respuesta as string }]);
      setEstado("cerrada");
    } else {
      setFallido({ texto, idMensaje });
      setEstado("error");
    }
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const texto = mensaje.trim();
    if (!texto || estado === "enviando" || estado === "cerrada") return;
    setTurnos((t) => [...t, { rol: "usuario", texto }]);
    setMensaje("");
    await procesar(texto, nuevoIdMensaje());
  };

  // Botón "Reintentar": reenvía el último mensaje (mismo id: si ya se había procesado, llega su respuesta).
  const reintentar = () => {
    const f = fallido;
    if (!f || estado === "enviando") return;
    void procesar(f.texto, f.idMensaje);
  };

  return (
    <div
      className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-3"
      onMouseEnter={() => setSobreMascota(true)}
      onMouseLeave={() => setSobreMascota(false)}
    >
      {abierto && (
        <div
          role="dialog"
          aria-label="NOVA, asistente virtual de OSC"
          className="flex h-[32rem] w-[23rem] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
          style={{ boxShadow: `${BORDE_NEON}, 0 24px 48px rgba(30,27,184,0.25)` }}
        >
          {/* Encabezado */}
          <div className="flex items-center justify-between px-4 py-3" style={{ background: GRADIENTE }}>
            <div className="flex items-center gap-3">
              <span className="relative inline-flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-white/15">
                <Image src="/agente/mascota-sm.webp" alt="" width={40} height={40} priority={false} />
              </span>
              <div className="leading-tight">
                <div className="text-sm font-bold text-white">NOVA</div>
                <div className="text-[11px] text-white/75">Español · English · Português</div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Nueva conversación"
                title="Nueva conversación"
                onClick={nuevaConversacion}
                className="rounded-full p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
              >
                <RotateCcw size={15} />
              </button>
              <button
                type="button"
                aria-label="Cerrar chat"
                onClick={() => setAbierto(false)}
                className="rounded-full p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Conversación */}
          <div
            ref={scrollRef}
            className="flex-1 space-y-3 overflow-y-auto px-4 py-3"
            style={{ background: "linear-gradient(180deg,#F6F5FF 0%,#FFFFFF 100%)" }}
            aria-live="polite"
          >
            {turnos.map((t, i) => (
              <div key={i} className={t.rol === "usuario" ? "flex justify-end" : "flex items-end gap-2"}>
                {t.rol === "agente" && (
                  <Image src="/agente/mascota-sm.webp" alt="" width={24} height={24} className="mb-1 shrink-0 rounded-full" />
                )}
                <div
                  className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed"
                  style={
                    t.rol === "usuario"
                      ? { background: GRADIENTE, color: "#fff", borderBottomRightRadius: 6 }
                      : { background: "#fff", color: "#1f2340", border: "1px solid #E6E3FF", borderBottomLeftRadius: 6 }
                  }
                >
                  {t.rol === "agente" ? renderTexto(t.texto) : t.texto}
                </div>
              </div>
            ))}
            {pideAceptacion && estado !== "enviando" && (
              <div className="rounded-2xl p-3 text-[13px] leading-relaxed" style={{ background: "#fff", border: "1px solid #C9C3FF", color: "#1f2340" }}>
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={casilla}
                    onChange={(e) => setCasilla(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ accentColor: "#5B2BE0" }}
                  />
                  <span>
                    <DeclaracionDatos formulario="chat" politica={politica} className="font-semibold underline underline-offset-2" />
                  </span>
                </label>
                <button
                  type="button"
                  onClick={aceptarPolitica}
                  disabled={!casilla || aceptando}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                  style={{ background: GRADIENTE }}
                >
                  {aceptando ? <Loader2 size={12} className="animate-spin" /> : null}
                  Continuar
                </button>
                {errorAceptacion && (
                  <p role="alert" className="m-0 mt-2 text-xs text-amber-700">{errorAceptacion}</p>
                )}
              </div>
            )}
            {estado === "enviando" && (
              <div className="flex items-center gap-2 text-xs" style={{ color: "#6B6A99" }}>
                <Loader2 size={12} className="animate-spin" />
                {demora ? "Sigo trabajando en tu mensaje, dame unos segundos…" : "Escribiendo…"}
              </div>
            )}
            {estado === "error" && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-amber-600" role="alert">
                <AlertCircle size={12} />
                <span>No pudimos responder. No necesitas escribir de nuevo:</span>
                {fallido && (
                  <button
                    type="button"
                    onClick={reintentar}
                    className="rounded-full px-3 py-1 text-xs font-bold text-white"
                    style={{ background: GRADIENTE }}
                  >
                    Reintentar
                  </button>
                )}
                <span>
                  o usa el{" "}
                  <a href="/contacto" className="underline">
                    formulario de contacto
                  </a>
                  .
                </span>
              </div>
            )}
          </div>

          {/* Entrada */}
          <form onSubmit={enviar} className="flex items-end gap-2 px-3 pt-3 pb-1" style={{ borderTop: "1px solid #ECEAFF" }}>
            {/* Enter envía; Shift+Enter (o Ctrl/Cmd+Enter) inserta un salto de línea. */}
            <textarea
              ref={inputRef}
              value={mensaje}
              rows={1}
              onChange={(e) => {
                setMensaje(e.target.value);
                if (estado === "error") setEstado("idle");
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
              maxLength={2000}
              disabled={estado === "cerrada"}
              placeholder={estado === "cerrada" ? "Conversación finalizada" : "Escribe tu mensaje… (Shift+Enter: salto de línea)"}
              aria-label="Mensaje para el asistente"
              className="max-h-[120px] flex-1 resize-none overflow-y-auto rounded-2xl px-4 py-2 text-sm leading-relaxed outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(138,43,255,0.35)] disabled:opacity-50"
              style={{ background: "#F3F1FF", border: "1px solid #DAD5FF", color: "#1f2340" }}
            />
            <button
              type="submit"
              disabled={estado === "enviando" || estado === "cerrada" || !mensaje.trim()}
              aria-label="Enviar mensaje"
              className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-all disabled:cursor-not-allowed disabled:opacity-50"
              style={{ background: GRADIENTE }}
            >
              <Send size={14} />
            </button>
          </form>
          <p className="px-4 pb-2 text-[10px] leading-snug" style={{ color: "#8D8BB5" }}>
            Asistente automatizado. Los datos que compartas se tratan según nuestra{" "}
            <EnlacePoliticaDatos politica={politica} className="underline underline-offset-2" />.
          </p>
        </div>
      )}

      {/* Burbuja de invitación (diseño "¿Tienes una pregunta?") */}
      {!abierto && (teaser || sobreMascota) && (
        <div
          className="relative flex max-w-[calc(100vw-6rem)] items-center gap-3 rounded-full bg-white py-2 pl-5 pr-2 shadow-xl"
          style={{ boxShadow: BORDE_NEON }}
          role="status"
        >
          <button
            type="button"
            aria-label="Ocultar invitación"
            onClick={ocultarTeaser}
            className="absolute -left-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] shadow"
            style={{ color: AZUL_TEXTO, border: "1px solid #DAD5FF" }}
          >
            <X size={11} />
          </button>
          <div className="leading-tight">
            <div className="text-sm font-extrabold" style={{ color: AZUL_TEXTO }}>
              ¿Tienes una pregunta?
            </div>
            <div className="text-xs" style={{ color: "#3A3780" }}>
              Soy NOVA, estoy aquí para ayudarte.
            </div>
          </div>
          <button
            type="button"
            aria-label="Abrir asistente"
            onClick={abrir}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:scale-105"
            style={{ background: GRADIENTE }}
          >
            <ArrowRight size={16} />
          </button>
        </div>
      )}

      {/* Botón flotante con la mascota */}
      <button
        type="button"
        aria-label={abierto ? "Cerrar asistente" : "Abrir asistente"}
        aria-expanded={abierto}
        onClick={() => (abierto ? setAbierto(false) : abrir())}
        onFocus={() => setSobreMascota(true)}
        onBlur={() => setSobreMascota(false)}
        className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full transition-transform hover:scale-105"
        style={{ background: GRADIENTE, boxShadow: `${BORDE_NEON}, 0 12px 28px rgba(30,27,184,0.35)` }}
      >
        {abierto ? (
          <X size={24} className="text-white" />
        ) : (
          <Image src="/agente/mascota.webp" alt="" width={64} height={64} className="h-16 w-16 object-contain" priority={false} />
        )}
      </button>
    </div>
  );
}
