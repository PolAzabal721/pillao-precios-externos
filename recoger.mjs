// Recoge precios públicos de la eShop de Nintendo y fichas de GAME que pide el comparador Pillao (pillaojuegos.com).
// 1) Lee lo que pidió Pillao en su última actualización: img.pillaojuegos.com/compartido/fuentes-pedidos-*.json
// 2) Pide esos precios a Nintendo (api.ec.nintendo.com, de 50 en 50) y esas fichas a GAME (despacio, como hace Pillao)
// 3) Deja dist/nintendo.json.gz y dist/game.json.gz, que el flujo sube a la publicación «datos» de este repositorio.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";

const NOMBRES = ["precios", "mundo", "francia", "europa-it", "europa-pt", "europa-be", "europa-nl", "europa-uk", "europa-pl"];
const VIEJO = 3 * 864e5; // pedidos de hace más de 3 días: no se usan
const CABECERAS = { "User-Agent": "Mozilla/5.0 (compatible; Pillao-comparador/2.0; +https://pillaojuegos.com)", "Accept-Language": "es-ES,es;q=0.9" };
// Las fichas de GAME, igual que las pide Pillao (GAME frena con HTTP 500 si se le piden muchas seguidas: más despacio y reintentos)
const NAVEGADOR = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "Accept-Language": "es-ES,es;q=0.9", Accept: "text/html,application/xhtml+xml" };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const GAME_MAX = +(process.env.GAME_MAX || 1500);

// 1) Pedidos
const nintendo = {}, game = new Set();
for (const n of NOMBRES) {
  try {
    const r = await fetch(`https://img.pillaojuegos.com/compartido/fuentes-pedidos-${n}.json?t=${Date.now()}`, { headers: CABECERAS });
    if (!r.ok) { console.log(`Pedidos ${n}: no hay (${r.status})`); continue; }
    const p = await r.json();
    if (Date.now() - Date.parse(p.fecha) > VIEJO) { console.log(`Pedidos ${n}: muy viejos (${p.fecha})`); continue; }
    for (const [pais, ids] of Object.entries(p.nintendo || {})) { const s = (nintendo[pais] ||= new Set()); for (const i of ids) s.add(String(i)); }
    for (const u of p.game || []) if (/^https:\/\/www\.game\.es\//.test(u)) game.add(u);
    console.log(`Pedidos ${n} (${p.fecha}): Nintendo ${Object.values(p.nintendo || {}).reduce((s, x) => s + x.length, 0)} · GAME ${(p.game || []).length}`);
  } catch (e) { console.log(`Pedidos ${n}: error ${e.message}`); }
}

// Si un país no llega en los pedidos (17-dic: una actualización fallida de Pillao subió la lista de España vacía y esta
// recogida se quedó sin España), se usan los ids de semilla-nintendo.json, sacados de los precios ya publicados.
try {
  const sem = JSON.parse(readFileSync("semilla-nintendo.json", "utf8"));
  for (const [pais, ids] of Object.entries(sem)) if (!nintendo[pais]?.size) { nintendo[pais] = new Set(ids.map(String)); console.log(`Pedidos ${pais}: no llegan; uso la semilla (${ids.length} ids)`); }
} catch {}

// 2a) Nintendo: de 50 en 50, 2 a la vez y con una pausa corta (si se le pide muy deprisa, Nintendo corta con HTTP 429)
const salidaN = { fecha: new Date().toISOString(), paises: {} };
const codigos = {};
for (const [pais, s] of Object.entries(nintendo)) {
  const ids = [...s], out = (salidaN.paises[pais] = {});
  const lotes = []; for (let i = 0; i < ids.length; i += 50) lotes.push(ids.slice(i, i + 50));
  let fallos = 0;
  const trabajo = async () => {
    while (lotes.length) {
      const lote = lotes.shift();
      for (let intento = 1; intento <= 6; intento++) {
        try {
          const r = await fetch(`https://api.ec.nintendo.com/v1/price?country=${pais}&lang=en&ids=${lote.join(",")}`);
          if (!r.ok) { codigos[r.status] = (codigos[r.status] || 0) + 1; throw new Error("HTTP " + r.status); }
          for (const p of (await r.json()).prices || []) out[String(p.title_id)] = p;
          break;
        } catch (e) { if (intento === 6) fallos++; else await esperar(5000 * 2 ** (intento - 1)); }
      }
      await esperar(300);
    }
  };
  await Promise.all([trabajo(), trabajo()]);
  console.log(`Nintendo ${pais}: ${Object.keys(out).length} de ${ids.length} precios${fallos ? ` (${fallos} lotes fallidos)` : ""}`);
}
if (Object.keys(codigos).length) console.log("Nintendo, respuestas con error (antes de reintentar):", JSON.stringify(codigos));

// 2b) GAME: mapas de productos tal cual; de las fichas solo lo que lee Pillao (datos del producto y datos de la página).
// Se parte de la recogida anterior (prev/game.json.gz): Pillao va pidiendo las fichas por bloques que rotan, así que si solo
// se guardara el último bloque casi nunca le llegarían (por eso salían tan pocos seminuevos). Se piden primero las que no
// tenemos y luego las más antiguas; las que nadie pide desde hace 5 días se quitan.
const salidaG = { fecha: new Date().toISOString(), mapas: {}, fichas: {} };
try {
  if (existsSync("prev/game.json.gz")) {
    const prev = JSON.parse(gunzipSync(readFileSync("prev/game.json.gz")).toString("utf8"));
    const corte = Date.now() - 5 * 864e5;
    for (const [u, f] of Object.entries(prev.fichas || {})) if (f.fecha && Date.parse(f.fecha) > corte && f.estado === 200) salidaG.fichas[u] = f;
    console.log(`GAME: ${Object.keys(salidaG.fichas).length} fichas de la recogida anterior (de menos de 5 días)`);
  }
} catch (e) { console.log("GAME: recogida anterior ilegible:", e.message); }
const edadG = (u) => Date.parse(salidaG.fichas[u]?.fecha || 0);
const reducir = (html) => [
  ...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/g),
  ...html.matchAll(/<script[^>]*>\s*self\.__next_f\.push\(\[1,"(?:\\.|[^"\\])*"\]\)\s*<\/script>/g),
].map((m) => m[0]).join("\n");
let nG = 0;
for (const u of [...game].sort((a, b) => (/\/sitemap\//.test(b) - /\/sitemap\//.test(a)) || edadG(a) - edadG(b)).slice(0, GAME_MAX)) {
  const mapa = /\/sitemap\//.test(u);
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(u, { headers: mapa ? CABECERAS : NAVEGADOR });
      if (r.ok) { const t = await r.text(); if (mapa) salidaG.mapas[u] = t; else salidaG.fichas[u] = { estado: 200, html: Buffer.from(reducir(t), "utf8").toString("utf8"), fecha: new Date().toISOString() }; nG++; break; }
      if ((r.status >= 500 || r.status === 429) && intento < 3) { await esperar(intento * 20000); continue; }
      if (!mapa && r.status === 404) salidaG.fichas[u] = { estado: 404, fecha: new Date().toISOString() };
      break;
    } catch (e) { if (intento >= 3) break; await esperar(5000); }
  }
  if (!mapa) await esperar(1500);
}
console.log(`GAME: ${Object.keys(salidaG.mapas).length} mapas y ${Object.keys(salidaG.fichas).length} fichas (${nG} bien) de ${game.size} pedidas`);

// 3) Resultado
mkdirSync("dist", { recursive: true });
// REGLA FIJA: un país que la vez anterior tenía precios y ahora no (sin pedidos o con todo fallado) se queda con los de antes
// si tienen menos de 2 días: Pillao nunca se queda sin precios por un fallo.
if (existsSync("prev/nintendo.json.gz")) {
  try {
    const prev = JSON.parse(gunzipSync(readFileSync("prev/nintendo.json.gz")).toString("utf8"));
    salidaN.fechas = {};
    for (const p of Object.keys(salidaN.paises)) salidaN.fechas[p] = salidaN.fecha;
    for (const [p, x] of Object.entries(prev.paises || {})) {
      const f = prev.fechas?.[p] || prev.fecha;
      if (Object.keys(salidaN.paises[p] || {}).length || !Object.keys(x).length || Date.now() - Date.parse(f) > 2 * 864e5) continue;
      salidaN.paises[p] = x; salidaN.fechas[p] = f; console.log(`Nintendo ${p}: sin precios nuevos; se quedan los anteriores (${f})`);
    }
  } catch (e) { console.log("Recogida anterior de Nintendo ilegible:", e.message); }
}
writeFileSync("dist/nintendo.json.gz", gzipSync(JSON.stringify(salidaN)));
writeFileSync("dist/game.json.gz", gzipSync(JSON.stringify(salidaG)));
console.log("Listo:", Object.entries(salidaN.paises).map(([p, x]) => `${p} ${Object.keys(x).length}`).join(" · "));
// Aviso (Healthchecks, en el flujo): un país pedido a Nintendo que no da ningún precio, o GAME sin ninguna ficha buena
const problemas = [];
for (const [pais, s] of Object.entries(nintendo)) if (s.size && !Object.keys(salidaN.paises[pais] || {}).length) problemas.push(`Nintendo ${pais}: 0 de ${s.size} precios`);
const fichasPedidas = [...game].filter((u) => !/\/sitemap\//.test(u)).length;
if (fichasPedidas && !nG) problemas.push(`GAME: 0 fichas buenas de ${fichasPedidas} pedidas`);
writeFileSync("dist/problemas.txt", problemas.join("; "));
if (problemas.length) console.log("::warning::" + problemas.join("; "));
