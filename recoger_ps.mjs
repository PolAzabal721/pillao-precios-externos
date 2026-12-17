// Recoge páginas públicas de PlayStation que pide el comparador Pillao (pillaojuegos.com): fichas de store.playstation.com
// (cualquier país) y páginas de juegos y mapa del sitio de www.playstation.com. Desde el 14-dic la PS Store da 403 a la IP
// del servidor de Pillao; desde GitHub se puede leer.
// 1) Lee lo pedido: img.pillaojuegos.com/compartido/fuentes-pedidos-*.json (campo «ps»)
// 2) Parte de la última recogida (publicación «datos», playstation.json.gz) y vuelve a pedir lo más antiguo primero
// 3) Deja dist/playstation.json.gz. De cada página solo guarda lo que lee Pillao (bloque de precio, plataformas, números
//    de ficha). Si una página falla (403, corte…), se queda la versión anterior; un 404 se guarda como 404.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";

const NOMBRES = ["precios", "mundo", "playstation", "francia", "europa-it", "europa-pt", "europa-be", "europa-nl", "europa-uk", "europa-pl"];
const VIEJO = 3 * 864e5;                       // pedidos de hace más de 3 días: no se usan
const OLVIDAR = 7 * 864e5;                     // páginas que nadie pide desde hace una semana: fuera
const MINUTOS = +(process.env.PS_MINUTOS || 100);
const HILOS = +(process.env.PS_HILOS || 4);
const CABECERAS = { "User-Agent": "Mozilla/5.0 (compatible; Pillao-comparador/2.0; +https://pillaojuegos.com)", "Accept-Language": "es-ES,es;q=0.9" };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const INICIO = Date.now(), queda = () => Date.now() - INICIO < MINUTOS * 60000;
const VALIDA = /^https:\/\/(store\.playstation\.com\/[a-z]{2}-[a-z]{2}\/(concept|product)\/[A-Za-z0-9_-]+|www\.playstation\.com\/[a-z]{2}-[a-z]{2}\/(sitemap\.xml|games\/[a-z0-9-]+\/))$/;

// 1) Pedidos
const pedidas = new Set();
for (const n of NOMBRES) {
  try {
    const r = await fetch(`https://img.pillaojuegos.com/compartido/fuentes-pedidos-${n}.json?t=${Date.now()}`, { headers: CABECERAS });
    if (!r.ok) { console.log(`Pedidos ${n}: no hay (${r.status})`); continue; }
    const p = await r.json();
    if (Date.now() - Date.parse(p.fecha) > VIEJO) { console.log(`Pedidos ${n}: muy viejos (${p.fecha})`); continue; }
    let k = 0; for (const u of p.ps || []) if (VALIDA.test(u)) { pedidas.add(u); k++; }
    console.log(`Pedidos ${n} (${p.fecha}): PlayStation ${k}`);
  } catch (e) { console.log(`Pedidos ${n}: error ${e.message}`); }
}

// Prueba a mano: PS_PRUEBA="url1,url2" añade esas direcciones
for (const u of (process.env.PS_PRUEBA || "").split(",").filter(Boolean)) if (VALIDA.test(u)) pedidas.add(u);

// Sin ningún pedido reciente (servidor parado…): no se toca la recogida anterior
if (!pedidas.size) { console.log("::warning::No hay pedidos recientes: se deja la recogida anterior"); process.exit(0); }

// 2) Lo de la vez anterior (lo baja el flujo a prev/playstation.json.gz)
let paginas = {};
try { if (existsSync("prev/playstation.json.gz")) paginas = JSON.parse(gunzipSync(readFileSync("prev/playstation.json.gz")).toString("utf8")).paginas || {}; }
catch (e) { console.log("Recogida anterior ilegible:", e.message); }
console.log(`Recogida anterior: ${Object.keys(paginas).length} páginas`);
const ahora = Date.now();
for (const [u, f] of Object.entries(paginas)) if (!pedidas.has(u) && ahora - Date.parse(f.fecha || 0) > OLVIDAR) delete paginas[u];

// Solo lo que leen los programas de Pillao
const reducir = (u, html) => {
  if (/sitemap\.xml$/.test(u)) return [...new Set([...html.matchAll(/\/[a-z]{2}-[a-z]{2}\/games\/[a-z0-9-]+\/</g)].map((m) => m[0]))].join("\n");
  if (/www\.playstation\.com/.test(u)) return [...new Set([
    ...[...html.matchAll(/store\.playstation\.com\/(?:[a-z]{2}-[a-z]{2}\/)?(?:concept|product)\/[A-Za-z0-9_-]+/g)].map((m) => m[0]),
    ...[...html.matchAll(/"conceptId"\s*:\s*"?\d+/g)].map((m) => m[0]),
  ])].join("\n");
  const ld = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/)?.[0] || "";
  const pl = html.match(/"platforms"\s*:\s*\[[^\]]*\]/)?.[0] || "";
  return ld + "\n" + pl;
};

// Orden: las que no tenemos, luego las más antiguas. Las de www.playstation.com, de una en una y con su Crawl-delay de 5 s.
const edad = (u) => Date.parse(paginas[u]?.fecha || 0);
const lista = [...pedidas].sort((a, b) => edad(a) - edad(b));
const tienda = lista.filter((u) => u.startsWith("https://store.")), web = lista.filter((u) => u.startsWith("https://www."));
const cuenta = { bien: 0, no_existe: 0, fallos: 0 }, codigos = {};
async function pedir(u) {
  try {
    const r = await fetch(u, { headers: CABECERAS, redirect: "follow", signal: AbortSignal.timeout(20000) });
    if (r.status === 404) { paginas[u] = { estado: 404, fecha: new Date().toISOString() }; cuenta.no_existe++; return; }
    if (!r.ok) { codigos[r.status] = (codigos[r.status] || 0) + 1; cuenta.fallos++; return; }
    // Copia de verdad del trozo (si no, Node guarda el trozo apuntando a la página entera y se queda sin memoria)
    paginas[u] = { html: Buffer.from(reducir(u, await r.text()), "utf8").toString("utf8"), fecha: new Date().toISOString() }; cuenta.bien++;
  } catch (e) { codigos[e.name] = (codigos[e.name] || 0) + 1; cuenta.fallos++; }
}
const hiloTienda = async () => { while (tienda.length && queda()) { await pedir(tienda.shift()); await esperar(400); } };
const hiloWeb = async () => { while (web.length && queda()) { await pedir(web.shift()); await esperar(5000); } };
await Promise.all([...Array.from({ length: HILOS }, hiloTienda), hiloWeb()]);
console.log(`PlayStation: ${pedidas.size} pedidas · ${JSON.stringify(cuenta)} · sin tiempo para ${tienda.length + web.length}` +
  (Object.keys(codigos).length ? ` · errores ${JSON.stringify(codigos)}` : ""));

// 3) Resultado. Si casi todo falla (bloqueo), no se pisa la recogida anterior.
const intentadas = cuenta.bien + cuenta.no_existe + cuenta.fallos;
if (intentadas >= 50 && cuenta.fallos > 0.8 * intentadas) { console.log("::warning::Casi todo ha fallado: se deja la recogida anterior"); mkdirSync("dist", { recursive: true }); writeFileSync("dist/problemas.txt", `PlayStation: ${cuenta.fallos} de ${intentadas} páginas fallidas`); process.exit(0); }
mkdirSync("dist", { recursive: true });
writeFileSync("dist/playstation.json.gz", gzipSync(JSON.stringify({ fecha: new Date().toISOString(), paginas })));
console.log(`Listo: ${Object.keys(paginas).length} páginas guardadas`);
