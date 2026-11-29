// Al proponer un intercambio: qué cartas encajan con una lista «Busco» y en qué orden se eligen.
// Sin DOM, para poder probarlo (tests/tradepick.test.js).
//
// Las listas son Map "id|foil" → copias (foil = 1 es «solo foil»; 0, «me vale cualquiera»).
// Lo que tiene alguien de cada carta es { n, f }: copias normales y foil.

import { baseName } from './ui.js';

const keyOf = (id, foil) => `${id}|${foil ? 1 : 0}`;
const NONE = { n: 0, f: 0 };

/** De la A a la Z por nombre (sin la versión) y, con el mismo nombre, por id. */
export const byName = (a, b) => baseName(a).localeCompare(baseName(b), 'es', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/** Cómo busca esta carta la lista: 'any' (cualquier acabado), 'foil' (solo foil) o null si no la busca. */
export function wantOf(want, id) {
  if (want.has(keyOf(id, false))) return 'any';
  if (want.has(keyOf(id, true))) return 'foil';
  return null;
}

/** ¿Lo que se tiene de la carta ({ n, f }) sirve a quien la busca? Quien busca solo foil, solo foil. */
export function fitsWant(want, id, have = NONE) {
  const how = wantOf(want, id);
  if (how === 'any') return have.n > 0 || have.f > 0;
  return how === 'foil' && have.f > 0;
}

/**
 * Ordena las cartas para elegir: primero las que encajan con `want` (según lo que se tiene de cada
 * una, haveOf(id) → { n, f }), después el resto; cada grupo de la A a la Z. Si no encaja ninguna,
 * todo de la A a la Z. Devuelve { cards, matches } (matches: Set de ids que encajan).
 */
export function sortForTrade(cards, want, haveOf) {
  const matches = new Set(cards.filter((c) => fitsWant(want, c.id, haveOf(c.id))).map((c) => c.id));
  const group = (c) => (matches.has(c.id) ? 0 : 1);
  return { cards: [...cards].sort((a, b) => group(a) - group(b) || byName(a, b)), matches };
}

/** Filas de una colección de la nube ([{ card_id, normal, foil }]) → Map id → { n, f }, sin las de 0. */
export function collectionMap(rows) {
  const out = new Map();
  for (const r of rows ?? []) {
    if (r.normal > 0 || r.foil > 0) out.set(r.card_id, { n: Math.max(0, r.normal), f: Math.max(0, r.foil) });
  }
  return out;
}
