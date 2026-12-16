// Recoge precios públicos de la eShop de Nintendo y fichas de GAME que pide el comparador Pillao (pillaojuegos.com).
// 1) Lee lo que pidió Pillao en su última actualización: img.pillaojuegos.com/compartido/fuentes-pedidos-*.json
// 2) Pide esos precios a Nintendo (api.ec.nintendo.com, de 50 en 50) y esas fichas a GAME (despacio, como hace Pillao)
// 3) Deja dist/nintendo.json.gz y dist/game.json.gz, que el flujo sube a la publicación «datos» de este repositorio.
import { mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const NOMBRES = ["precios", "francia", "europa-it", "europa-pt", "europa-be", "europa-nl", "europa-uk", "europa-pl"];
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

// 2b) GAME: mapas de productos tal cual; de las fichas solo lo que lee Pillao (datos del producto y datos de la página)
const salidaG = { fecha: new Date().toISOString(), mapas: {}, fichas: {} };
const reducir = (html) => [
  ...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/g),
  ...html.matchAll(/<script[^>]*>\s*self\.__next_f\.push\(\[1,"(?:\\.|[^"\\])*"\]\)\s*<\/script>/g),
].map((m) => m[0]).join("\n");
let nG = 0;
for (const u of [...game].sort((a, b) => /\/sitemap\//.test(b) - /\/sitemap\//.test(a)).slice(0, GAME_MAX)) {
  const mapa = /\/sitemap\//.test(u);
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(u, { headers: mapa ? CABECERAS : NAVEGADOR });
      if (r.ok) { const t = await r.text(); if (mapa) salidaG.mapas[u] = t; else salidaG.fichas[u] = { estado: 200, html: reducir(t) }; nG++; break; }
      if ((r.status >= 500 || r.status === 429) && intento < 3) { await esperar(intento * 20000); continue; }
      if (!mapa) salidaG.fichas[u] = { estado: r.status };
      break;
    } catch (e) { if (intento >= 3) break; await esperar(5000); }
  }
  if (!mapa) await esperar(1500);
}
console.log(`GAME: ${Object.keys(salidaG.mapas).length} mapas y ${Object.keys(salidaG.fichas).length} fichas (${nG} bien) de ${game.size} pedidas`);

// 3) Resultado
mkdirSync("dist", { recursive: true });
writeFileSync("dist/nintendo.json.gz", gzipSync(JSON.stringify(salidaN)));
writeFileSync("dist/game.json.gz", gzipSync(JSON.stringify(salidaG)));
console.log("Listo:", Object.entries(salidaN.paises).map(([p, x]) => `${p} ${Object.keys(x).length}`).join(" · "));
