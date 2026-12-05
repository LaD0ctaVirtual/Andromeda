import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/* ───────── Configuración ───────── */
const COOKIE = "admin_session";
const SESSION_SECONDS = 60 * 60 * 12; // 12 h
const MAX_BYTES = 4_000_000;
const exists = async (s, key) => (await s.getMetadata(key)) !== null;
const TYPES = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  xml: "application/xml; charset=utf-8",
};
const BIN = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
};
Object.assign(TYPES, BIN);
const ALLOWED = Object.keys(TYPES);
const isBin = (p) => extOf(p) in BIN;

const store = () => getStore({ name: "template", consistency: "strong" });
const extOf = (p) => (p.split(".").pop() || "").toLowerCase();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

/* ───────── Seguridad ───────── */
function env() {
  const { ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET } = process.env;
  if (!ADMIN_USER || !ADMIN_PASSWORD || !SESSION_SECRET) {
    throw new HttpError(500, "Faltan variables de entorno: ADMIN_USER, ADMIN_PASSWORD y SESSION_SECRET.");
  }
  return { ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET };
}

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const b64 = (s) => Buffer.from(s).toString("base64url");

function sign(secret, payload) {
  const body = b64(JSON.stringify(payload));
  const mac = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function verify(secret, token) {
  if (!token || !token.includes(".")) return null;
  const [body, mac] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    return payload.exp > Date.now() / 1000 ? payload : null;
  } catch {
    return null;
  }
}

function getCookie(req, name) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

function requireAuth(req) {
  const { SESSION_SECRET } = env();
  const session = verify(SESSION_SECRET, getCookie(req, COOKIE));
  if (!session) throw new HttpError(401, "No autorizado");
  if (req.method !== "GET" && req.headers.get("x-requested-with") !== "admin") {
    throw new HttpError(403, "Solicitud no permitida");
  }
  return session;
}

// Límite de intentos (por instancia, mejor esfuerzo)
const attempts = new Map();
function checkLimit(ip) {
  const now = Date.now();
  const a = attempts.get(ip);
  if (a && now - a.t < 10 * 60_000 && a.n >= 8) {
    throw new HttpError(429, "Demasiados intentos. Probá de nuevo en unos minutos.");
  }
}
function registerFail(ip) {
  const now = Date.now();
  const a = attempts.get(ip);
  attempts.set(ip, !a || now - a.t > 10 * 60_000 ? { n: 1, t: now } : { n: a.n + 1, t: a.t });
}

/* ───────── Utilidades ───────── */
function cleanPath(raw) {
  const p = String(raw || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = p.split("/");
  if (!p || p.length > 200 || parts.some((s) => !s || s === "." || s === ".." || s.startsWith("."))) {
    throw new HttpError(400, "Ruta inválida");
  }
  if (!ALLOWED.includes(extOf(p))) {
    throw new HttpError(400, `Tipo no permitido. Usá: ${ALLOWED.join(", ")}`);
  }
  return p;
}

async function readRepoTemplate() {
  const roots = [
    path.join(process.cwd(), "template"),
    process.env.LAMBDA_TASK_ROOT && path.join(process.env.LAMBDA_TASK_ROOT, "template"),
    path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "template"),
  ].filter(Boolean);

  for (const root of roots) {
    try {
      await fs.access(root);
    } catch {
      continue;
    }
    const out = [];
    const walk = async (dir) => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.name.startsWith(".")) continue;
        if (e.isDirectory()) await walk(full);
        else if (ALLOWED.includes(extOf(e.name))) {
          const key = path.relative(root, full).split(path.sep).join("/");
          if (extOf(e.name) in BIN) {
            const buf = await fs.readFile(full);
            out.push({ key, content: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
          } else {
            out.push({ key, content: await fs.readFile(full, "utf8") });
          }
        }
      }
    };
    await walk(root);
    return out;
  }
  throw new HttpError(404, "No se encontró la carpeta template en el deploy.");
}

/* ───────── Servidor público: / y /t/* ───────── */
const page = (title, body, status = 200) =>
  new Response(
    `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
      `<body style="font-family:system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 20px;color:#15202b">${body}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }
  );

async function servePublic(pathname) {
  let key = decodeURIComponent(pathname).replace(/^\/t(?=\/|$)/, "").replace(/^\/+/, "");
  const isRoot = key === "";
  if (!key || key.endsWith("/")) key += "index.html";
  const hasExt = /\.[a-z0-9]+$/i.test(key);
  const candidates = hasExt ? [key] : [`${key}.html`, `${key}/index.html`];
  const s = store();

  for (const c of candidates) {
    let k;
    try {
      k = cleanPath(c);
    } catch {
      continue;
    }
    const bin = isBin(k);
    const data = await s.get(k, { type: bin ? "arrayBuffer" : "text" });
    if (data === null) continue;
    return new Response(data, {
      headers: {
        "content-type": TYPES[extOf(k)],
        "access-control-allow-origin": "*",
        "cache-control": bin ? "public, max-age=300" : "public, max-age=0, must-revalidate",
        // Cachea en el CDN de Netlify para no invocar la función en cada visita
        "netlify-cdn-cache-control": "public, s-maxage=60, stale-while-revalidate=300",
      },
    });
  }

  if (isRoot) {
    return page(
      "Sitio en preparación",
      `<h1>Todavía no hay contenido</h1><p>Entrá al <a href="/admin/">panel de administración</a>, subí tu <b>index.html</b> a la carpeta template y recargá esta página.</p>`
    );
  }
  return page("No encontrado", `<h1>Página no encontrada</h1><p><a href="/">Volver al inicio</a></p>`, 404);
}

/* ───────── Handler ───────── */
export default async (req, context) => {
  const url = new URL(req.url);
  const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
  try {
    if (url.pathname === "/admin") return Response.redirect(new URL("/admin/", url), 301);
    if (!isApi) {
      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Método no permitido");
      return await servePublic(url.pathname);
    }

    const route = url.pathname.replace(/^\/api\/?/, "");
    const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";

    /* — Login / sesión — */
    if (route === "login" && req.method === "POST") {
      const { ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET } = env();
      checkLimit(ip);
      const { user, pass } = await req.json().catch(() => ({}));
      const ok = safeEqual(user ?? "", ADMIN_USER) & safeEqual(pass ?? "", ADMIN_PASSWORD);
      if (!ok) {
        registerFail(ip);
        await new Promise((r) => setTimeout(r, 800));
        throw new HttpError(401, "Usuario o contraseña incorrectos");
      }
      attempts.delete(ip);
      const token = sign(SESSION_SECRET, { u: user, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS });
      return json(
        { ok: true },
        200,
        { "set-cookie": `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}` }
      );
    }

    if (route === "logout" && req.method === "POST") {
      return json({ ok: true }, 200, { "set-cookie": `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0` });
    }

    // Todo lo de abajo requiere sesión
    requireAuth(req);

    if (route === "me") return json({ ok: true });

    if (route === "files" && req.method === "GET") {
      const { blobs } = await store().list();
      return json({ files: blobs.map((b) => b.key).sort() });
    }

    if (route === "file") {
      const key = cleanPath(url.searchParams.get("path"));
      const s = store();

      if (req.method === "GET") {
        if (isBin(key)) {
          const buf = await s.get(key, { type: "arrayBuffer" });
          if (buf === null) throw new HttpError(404, "El archivo no existe");
          return new Response(buf, { headers: { "content-type": TYPES[extOf(key)], "cache-control": "no-store" } });
        }
        const data = await s.get(key, { type: "text" });
        if (data === null) throw new HttpError(404, "El archivo no existe");
        return new Response(data, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
      }
      if (req.method === "PUT") {
        const body = isBin(key) ? await req.arrayBuffer() : await req.text();
        const size = isBin(key) ? body.byteLength : body.length;
        if (size > MAX_BYTES) throw new HttpError(413, "Archivo demasiado grande (máx. 4 MB)");
        await s.set(key, body);
        return json({ ok: true });
      }
      if (req.method === "DELETE") {
        await s.delete(key);
        return json({ ok: true });
      }
    }

    if (route === "rename" && req.method === "POST") {
      const { from, to } = await req.json();
      const a = cleanPath(from);
      const b = cleanPath(to);
      const s = store();
      if (extOf(a) !== extOf(b)) throw new HttpError(400, "No se puede cambiar la extensión");
      if (await exists(s, b)) throw new HttpError(409, "Ya existe un archivo con ese nombre");
      const data = await s.get(a, { type: "arrayBuffer" });
      if (data === null) throw new HttpError(404, "El archivo no existe");
      await s.set(b, data);
      await s.delete(a);
      return json({ ok: true });
    }

    // Copia lo que hay en la carpeta /template del repositorio hacia Blobs
    if (route === "sync" && req.method === "POST") {
      const { overwrite } = await req.json().catch(() => ({}));
      const s = store();
      const items = await readRepoTemplate();
      let created = 0;
      let skipped = 0;
      for (const { key, content } of items) {
        if (!overwrite && (await exists(s, key))) {
          skipped++;
          continue;
        }
        await s.set(key, content);
        created++;
      }
      return json({ ok: true, created, skipped });
    }

    throw new HttpError(404, "Ruta no encontrada");
  } catch (err) {
    if (!isApi) {
      console.error(err);
      return page("Error", `<h1>${err instanceof HttpError ? err.message : "Error interno"}</h1>`, err.status || 500);
    }
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: "Error interno" }, 500);
  }
};

// "/*" sirve el sitio público (index.html del template); preferStatic deja que /admin/ siga siendo estático.
export const config = { path: ["/api/*", "/t", "/t/*", "/*"], preferStatic: true };
