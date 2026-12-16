// Mazos meta (web/data/meta.json, ver tools/meta_decks.py): qué Leyendas dominan los torneos recientes
// y cómo filtrar y ordenar sus mazos. Sin DOM, para poder probarlo (tests/meta.test.js).

import { legendKey, champTag, usage, validate } from './deckrules.js';

/**
 * Los mazos del archivo con lo que hace falta para pintarlos: { ...deck, legendCard, event, name }.
 * Se quedan fuera los que llevan cartas que la app no conoce (p. ej. si cards.json va por detrás).
 */
export function metaDecks(meta, byId) {
  if (!meta?.decks) return [];
  return meta.decks.flatMap((d) => {
    const legendCard = byId.get(d.legend);
    const event = meta.events[d.event];
    if (!legendCard || !event || !Object.keys(usage(d)).every((id) => byId.has(id))) return [];
    const champ = champTag(legendCard) ?? legendKey(legendCard);
    return [{ ...d, sideboard: d.sideboard ?? {}, legendCard, event, name: `${champ} · ${d.player || 'Anónimo'}` }];
  });
}

/**
 * Separa los mazos legales hoy de los que no (p. ej. llevan una carta baneada después del torneo):
 * { legal, illegal }. Los ilegales no se recomiendan: la hoja de mazos meta solo enseña los legales.
 * now: la fecha con la que se decide si un baneo ya ha entrado (por defecto, hoy).
 */
export function splitLegal(decks, { byId, now = new Date() }) {
  const legal = [], illegal = [];
  for (const d of decks) (validate(d, { byId, now }).legal ? legal : illegal).push(d);
  return { legal, illegal };
}

/**
 * Leyendas de los mazos meta, de más a menos presentes: { key, legend, decks, share, wins, top }.
 * share: % de los mazos meta (entero); wins: torneos ganados; top: el mejor puesto.
 */
export function metaLegends(decks) {
  const by = new Map();
  for (const d of decks) {
    const key = legendKey(d.legendCard);
    const cur = by.get(key) ?? { key, legend: d.legendCard, decks: 0, wins: 0, top: Infinity };
    cur.decks += 1;
    if (d.place === 1) cur.wins += 1;
    cur.top = Math.min(cur.top, d.place);
    by.set(key, cur);
  }
  return [...by.values()]
    .map((r) => ({ ...r, share: decks.length ? Math.round((100 * r.decks) / decks.length) : 0 }))
    .sort((a, b) => b.decks - a.decks || b.wins - a.wins || a.key.localeCompare(b.key));
}

/** Texto sin tildes ni mayúsculas, para buscar. */
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Filtra y ordena los mazos meta.
 * filter: { legend: legendKey | '', q: texto (carta, jugador o torneo), sort: 'recent' | 'place' | 'owned' }
 * progress(deck): { pct, cost } (solo hace falta para sort = 'owned').
 */
export function filterMeta(decks, { legend = '', q = '', sort = 'recent' } = {}, { byId, progress } = {}) {
  const words = plain(q).split(/\s+/).filter(Boolean);
  const list = decks.filter((d) => {
    if (legend && legendKey(d.legendCard) !== legend) return false;
    if (!words.length) return true;
    const names = Object.keys(usage(d)).map((id) => byId?.get(id)?.name ?? '').join(' ');
    const hay = plain(`${d.player} ${d.event.name} ${d.legendCard.name} ${names}`);
    return words.every((w) => hay.includes(w));
  });
  const recent = (a, b) => b.event.date.localeCompare(a.event.date) || b.event.players - a.event.players || a.place - b.place;
  if (sort === 'place') return list.sort((a, b) => a.place - b.place || b.event.players - a.event.players || recent(a, b));
  if (sort === 'owned' && progress) {
    const p = new Map(list.map((d) => [d, progress(d)]));
    return list.sort((a, b) => p.get(b).pct - p.get(a).pct || p.get(a).cost - p.get(b).cost || recent(a, b));
  }
  return list.sort(recent);
}

/** "1.º", "2.º"… */
export const placeText = (place) => `${place}.º`;
