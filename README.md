# Pillao · precios externos

Recoge precios **públicos** de la eShop de Nintendo, de las fichas de GAME y de PlayStation Store que necesita el comparador
[Pillao](https://pillaojuegos.com), y los deja en la publicación [«datos»](../../releases/tag/datos):

- `nintendo.json.gz`: precios de la eShop por país (los mismos que muestra Nintendo en su tienda).
- `game.json.gz`: mapas de productos y fichas de GAME (solo los datos del producto).
- `playstation.json.gz`: fichas de PlayStation Store de cada país y páginas de juegos de playstation.com (solo el bloque de precio, las plataformas y los números de ficha). Lo recoge `recoger_ps.mjs` cada 2 horas; si una página falla, se queda la anterior.

- `fotos-externas.json.gz`: fotos de tiendas que bloquean al servidor de Pillao (Driffle…), tal cual; Pillao las recomprime. Lo recoge `recoger_fotos.mjs` cada 6 horas.

Qué se pide lo decide Pillao en cada actualización (`img.pillaojuegos.com/compartido/fuentes-pedidos-*.json`).
