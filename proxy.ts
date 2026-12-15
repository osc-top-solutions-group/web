import { NextRequest, NextResponse } from "next/server";
import { ES_PRODUCCION } from "@/lib/entorno";

const REPORT_ENDPOINT = "/api/csp-report";

/*
 * CSP diferenciado por ruta, en modo ENFORCING (dic-2026, hallazgo SecurityScorecard
 * "CSP contiene directivas generales"). Antes estuvo en Report-Only para observar.
 *
 * DEFAULT = POLÍTICA ESTRICTA (nonce, sin unsafe-inline). Toda ruta que no
 * esté clasificada explícitamente en MARKETING_PREFIXES hereda la política
 * fuerte: el fallo por olvido queda del lado seguro. El costo de entrada del
 * default estricto es que la página DEBE renderizar dinámicamente
 * (export const dynamic = "force-dynamic") para que Next.js inyecte el nonce;
 * una página estática bajo política estricta queda sin hidratar al activar
 * enforcing (los scripts flight self.__next_f.push no llevan nonce).
 *
 * frame-ancestors SÍ va en esta CSP: el ALB de GCP reemplaza la cabecera
 * Content-Security-Policy de la respuesta si la define como custom header, así
 * que la del balanceador se retiró y la app emite la política completa.
 * Deliberadamente NO se emiten aquí: Strict-Transport-Security,
 * X-Content-Type-Options ni Referrer-Policy — el Global External ALB de GCP ya
 * los envía y duplicarlos causa intersecciones/conflictos en el navegador.
 */

/*
 * Rutas de marketing prerenderizadas: script-src con 'unsafe-inline'.
 *
 * ⚠ Agregar una ruta aquí implica RENUNCIAR a la protección contra XSS inline
 * en esa ruta. Solo deben entrar páginas que no rendericen contenido de
 * terceros ni datos de usuario (contenido 100% controlado por este repo).
 *
 * Cada prefijo cubre la ruta exacta y sus hijas ("/soluciones" cubre también
 * los slugs públicos SEO que next.config.ts reescribe). "/" es solo exacta.
 */
const MARKETING_PREFIXES = [
  "/",
  "/beyond-tech",
  "/carrera",
  "/compliance",
  "/contacto",
  "/frente-critico",
  "/guias",
  "/industrias",
  "/inversionistas",
  "/nosotros",
  "/osc-connect",
  "/soluciones",
  "/vcard",
];

/*
 * Excepciones que SIEMPRE son estrictas aunque un prefijo de marketing las
 * cubra: artículos que renderizan HTML de WordPress con dangerouslySetInnerHTML.
 * (El listado /beyond-tech/blog no renderiza contenido externo y es marketing.)
 * Y la consulta de casos del Centro de Servicio, que muestra datos del cliente
 * (texto de sus casos) traídos de la mesa de servicio.
 */
const STRICT_OVERRIDES = ["/beyond-tech/blog/", "/osc-connect/centro-de-servicio/casos"];

function isStrictRoute(pathname: string): boolean {
  if (STRICT_OVERRIDES.some((p) => pathname.startsWith(p))) return true;
  const isMarketing = MARKETING_PREFIXES.some((p) =>
    p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`)
  );
  return !isMarketing;
}

function buildCsp(scriptSrc: string): string {
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    // Tailwind v4 + framer-motion + estilos inline requieren unsafe-inline
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data: https://images.unsplash.com https://osctopsolutionsgroup.com https://www.telesemana.com https://radartecnologico.com https://itenlinea.com https://imagenes.portafolio.co https://www.acis.org.co https://www.googletagmanager.com https://www.google-analytics.com",
    // next/font auto-hospeda Montserrat/Inter
    "font-src 'self'",
    // cdn.jsdelivr.net: GeoJSON del mapa (react-simple-maps, fetch en cliente)
    // dominios de Google: beacons de GA4 (incluye endpoints regionales,
    // www.google.com/g/collect y googletagmanager.com/td, vistos en los reportes CSP)
    "connect-src 'self' https://cdn.jsdelivr.net https://www.google-analytics.com https://analytics.google.com https://*.google-analytics.com https://stats.g.doubleclick.net https://www.google.com https://www.googletagmanager.com",
    // Spotify: embeds de podcast · googletagmanager: iframe <noscript> de GTM
    "frame-src 'self' https://open.spotify.com https://www.googletagmanager.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Antes la enviaba el balanceador (custom header); ahora va aquí (ver arriba)
    "frame-ancestors 'self'",
    "upgrade-insecure-requests",
    `report-uri ${REPORT_ENDPOINT}`,
    "report-to csp-endpoint",
  ].join("; ");
}

/*
 * Asistente virtual: el widget llama a /agente-api/* por ruta relativa y aquí,
 * en tiempo de ejecución, se reenvía al orquestador (proyecto GCP
 * agente-ai-511121). Se hace en el proxy y no en `rewrites()` de next.config
 * porque aquello se resuelve en el build y la URL del orquestador debe poder
 * cambiarse con una variable de entorno del servicio (AGENTE_API_ORIGIN) sin
 * reconstruir la imagen. El navegador nunca sale del origen: sin CORS ni CSP.
 */
const AGENTE_API_PREFIX = "/agente-api/";

/*
 * El balanceador de Google deja X-Forwarded-For como
 * "<valores que trajera el cliente>, <IP real del cliente>, <IP del balanceador>":
 * la IP fiable es la penúltima. Lo que el cliente haya puesto por su cuenta se ignora.
 */
function ipDelVisitante(xff: string | null): string | null {
  if (!xff) return null;
  const partes = xff.split(",").map((s) => s.trim()).filter(Boolean);
  if (partes.length >= 2) return partes[partes.length - 2];
  return partes[0] ?? null;
}

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith(AGENTE_API_PREFIX)) {
    // La aceptación de la política de datos la entrega el servidor (/api/nova/aceptacion), con la
    // evidencia que él mismo arma: desde el navegador esta ruta no existe.
    // Sin distinguir mayúsculas ni barras repetidas: el orquestador (Express) tampoco las distingue.
    if (request.nextUrl.pathname.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "") === "/agente-api/aceptacion") {
      return NextResponse.json({ error: "No encontrado" }, { status: 404 });
    }
    const origin = (process.env.AGENTE_API_ORIGIN ?? "").replace(/\/+$/, "");
    if (!origin) {
      return NextResponse.json({ error: "Asistente no disponible" }, { status: 503 });
    }
    const destino = new URL(request.nextUrl.pathname + request.nextUrl.search, origin);
    // El orquestador ve como cliente la IP de salida de este servicio (todos los
    // visitantes compartirían un mismo límite de tasa). Se le pasa la IP real del
    // visitante y un token compartido (AGENTE_ORIGEN_TOKEN) para que solo acepte
    // ese dato, y solo tráfico, que venga de la web.
    const headers = new Headers(request.headers);
    // Al orquestador no le llegan las cookies ni credenciales del visitante, ni cabeceras x-agente-* que
    // haya puesto por su cuenta: las únicas válidas son las que se fijan aquí abajo.
    for (const nombre of [...headers.keys()]) {
      if (nombre === "cookie" || nombre === "authorization" || nombre.startsWith("x-agente-")) headers.delete(nombre);
    }
    const ipVisitante = ipDelVisitante(request.headers.get("x-forwarded-for"));
    if (ipVisitante) headers.set("x-agente-cliente-ip", ipVisitante);
    const token = process.env.AGENTE_ORIGEN_TOKEN ?? "";
    if (token) headers.set("x-agente-origen", token);
    return NextResponse.rewrite(destino, { request: { headers } });
  }

  const isDev = process.env.NODE_ENV === "development";
  const devEval = isDev ? " 'unsafe-eval'" : "";
  const analyticsHosts =
    "https://www.googletagmanager.com https://www.google-analytics.com";

  const requestHeaders = new Headers(request.headers);
  let csp: string;

  if (isStrictRoute(request.nextUrl.pathname)) {
    /* Política estricta (default): nonce */
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    csp = buildCsp(`'self' 'nonce-${nonce}' ${analyticsHosts}${devEval}`);
    requestHeaders.set("x-nonce", nonce);
    // Next.js lee este request header para inyectar el nonce en sus propios
    // scripts durante el render dinámico (no afecta al response).
    requestHeaders.set("Content-Security-Policy", csp);
  } else {
    /* Marketing prerenderizado (lista explícita) */
    csp = buildCsp(`'self' 'unsafe-inline' ${analyticsHosts}${devEval}`);
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Reporting-Endpoints", `csp-endpoint="${REPORT_ENDPOINT}"`);
  // QA: que ningún buscador indexe web-qa.* aunque IAP se desactive algún día.
  // Cabecera en runtime: cubre también estáticos y rutas que no leen metadata.
  if (!ES_PRODUCCION) response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");

  return response;
}

export const config = {
  matcher: [
    /*
     * Se excluyen: API routes, estáticos de Next, optimización de imágenes,
     * favicon y prefetches de next/link.
     */
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|favicon.png).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
