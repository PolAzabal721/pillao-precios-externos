// Fotos que el servidor de Pillao no puede bajar (Akamai bloquea su IP en Driffle y otras tiendas).
// 1) Lee la lista: img.pillaojuegos.com/compartido/fotos-pedidas.json (la deja «Publicar web»)
// 2) Baja cada foto desde GitHub (solo imágenes, como mucho 4 MB cada una)
// 3) Deja dist/fotos-externas.json.gz ({ fotos: { url: base64 } }). En el servidor se recomprimen a WebP como todas.
// Parte de la recogida anterior: lo que ya se bajó y se sigue pidiendo no se vuelve a bajar.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";

const UA = { "User-Agent": "Mozilla/5.0 (compatible; Pillao-fotos/1.0; +https://pillaojuegos.com)" };
const MAX = 4 * 1024 * 1024, TOPE_TOTAL = 150 * 1024 * 1024, HILOS = 6;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let lista = [];
try {
  const r = await fetch(`https://img.pillaojuegos.com/compartido/fotos-pedidas.json?t=${Date.now()}`, { headers: UA });
  if (r.ok) { const d = await r.json(); if (Date.now() - Date.parse(d.fecha) < 3 * 864e5) lista = (d.urls || []).filter((u) => /^https:\/\//.test(u)); else console.log("Lista muy vieja:", d.fecha); }
  else console.log("Sin lista de fotos:", r.status);
} catch (e) { console.log("Lista de fotos: error", e.message); }
if (!lista.length) { console.log("Nada que bajar: se deja la recogida anterior"); process.exit(0); }

let prev = {};
try { if (existsSync("prev/fotos-externas.json.gz")) prev = JSON.parse(gunzipSync(readFileSync("prev/fotos-externas.json.gz")).toString("utf8")).fotos || {}; } catch (e) { console.log("Recogida anterior ilegible:", e.message); }

const fotos = {}; let total = 0, bien = 0, mal = 0, reusadas = 0;
for (const u of lista) if (prev[u]) { fotos[u] = prev[u]; total += prev[u].length; reusadas++; }
const cola = lista.filter((u) => !fotos[u]);
const una = async () => {
  while (cola.length && total < TOPE_TOTAL) {
    const u = cola.shift();
    try {
      const r = await fetch(u, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(20000) });
      const tipo = r.headers.get("content-type") || "";
      if (!r.ok || !/^image\//.test(tipo)) { mal++; continue; }
      const b = Buffer.from(await r.arrayBuffer());
      if (!b.length || b.length > MAX) { mal++; continue; }
      fotos[u] = b.toString("base64"); total += fotos[u].length; bien++;
    } catch { mal++; }
    await esperar(150);
  }
};
await Promise.all(Array.from({ length: HILOS }, una));
console.log(`Fotos: ${lista.length} pedidas · ${reusadas} ya estaban · ${bien} bajadas · ${mal} sin poder bajar · ${Math.round(total / 1048576)} MB`);
if (!Object.keys(fotos).length) { console.log("::warning::Ninguna foto: se deja la recogida anterior"); process.exit(0); }
mkdirSync("dist", { recursive: true });
writeFileSync("dist/fotos-externas.json.gz", gzipSync(JSON.stringify({ fecha: new Date().toISOString(), fotos })));
