// Mazos meta (web/js/metarules.js): preparar los mazos de meta.json, las Leyendas más jugadas y
// filtrar/ordenar. Y que el meta.json publicado tenga la forma que espera la app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { metaDecks, metaLegends, filterMeta, splitLegal } from '../web/js/metarules.js';
import { usage, MAIN_SIZE, RUNES, BATTLEFIELDS } from '../web/js/deckrules.js';
import { byId, named, jinxDeck, BEFORE_RADIANCE, AFTER_RADIANCE } from './helpers.js';

const events = [
  { name: 'Torneo grande', date: '2026-11-20', players: 120, slug: 'grande' },
  { name: 'Torneo pequeño', date: '2026-11-27', players: 18, slug: 'pequeno' },
];

/** Un archivo meta.json con mazos de Jinx y uno de otra Leyenda (la de Jinx con otra Leyenda). */
function sampleMeta() {
  const jinx = jinxDeck();
  const other = { ...jinxDeck(), legend: named('Ahri - Nine-Tailed Fox').id };
  const pick = ({ legend, champion, main, runes, battlefields, sideboard }) => ({ legend, champion, main, runes, battlefields, sideboard });
  return {
    updated: '2026-11-29', days: 30, events,
    decks: [
      { id: 'a', event: 0, place: 1, player: 'Ana', ...pick(jinx) },
      { id: 'b', event: 0, place: 3, player: 'Bea', ...pick(jinx) },
      { id: 'c', event: 1, place: 2, player: 'Carla', ...pick(other) },
      { id: 'd', event: 1, place: 1, player: 'Dani', ...pick(jinx), main: { ...jinx.main, 'no-existe-001': 1 } },
    ],
  };
}

test('metaDecks: añade Leyenda y torneo y deja fuera los que llevan cartas desconocidas', () => {
  const decks = metaDecks(sampleMeta(), byId);
  assert.deepEqual(decks.map((d) => d.id), ['a', 'b', 'c']);
  assert.equal(decks[0].legendCard.name, 'Jinx - Loose Cannon');
  assert.equal(decks[0].event.name, 'Torneo grande');
  assert.equal(decks[0].name, 'Jinx · Ana');
  assert.equal(metaDecks(null, byId).length, 0);
});

test('metaLegends: de más a menos mazos, con % y victorias', () => {
  const rows = metaLegends(metaDecks(sampleMeta(), byId));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].legend.name, 'Jinx - Loose Cannon');
  assert.equal(rows[0].decks, 2);
  assert.equal(rows[0].share, 67);
  assert.equal(rows[0].wins, 1);
  assert.equal(rows[1].wins, 0);
  assert.equal(rows[1].top, 2);
});

test('filterMeta: por Leyenda, por texto (carta, jugador, torneo) y orden', () => {
  const decks = metaDecks(sampleMeta(), byId);
  const opts = { byId };
  assert.deepEqual(filterMeta(decks, {}, opts).map((d) => d.id), ['c', 'a', 'b'], 'más recientes primero');
  assert.deepEqual(filterMeta(decks, { sort: 'place' }, opts).map((d) => d.id), ['a', 'c', 'b']);
  assert.deepEqual(filterMeta(decks, { legend: 'Jinx - Loose Cannon' }, opts).map((d) => d.id), ['a', 'b']);
  assert.deepEqual(filterMeta(decks, { q: 'bea' }, opts).map((d) => d.id), ['b']);
  assert.deepEqual(filterMeta(decks, { q: 'PEQUEÑO' }, opts).map((d) => d.id), ['c'], 'sin importar mayúsculas ni tildes');
  const card = byId.get(Object.keys(decks[0].main)[0]);
  assert.equal(filterMeta(decks, { q: card.name }, opts).length, 3, 'por el nombre de una carta que llevan todos');
  const pct = { a: 10, b: 90, c: 50 };
  const sorted = filterMeta(decks, { sort: 'owned' }, { byId, progress: (d) => ({ pct: pct[d.id], cost: 0 }) });
  assert.deepEqual(sorted.map((d) => d.id), ['b', 'c', 'a']);
});

test('el meta.json publicado: cartas conocidas y mazos completos', { skip: !existsSync(new URL('../web/data/meta.json', import.meta.url)) }, () => {
  const meta = JSON.parse(readFileSync(new URL('../web/data/meta.json', import.meta.url), 'utf8'));
  assert.ok(meta.decks.length > 0);
  for (const d of meta.decks) {
    assert.ok(meta.events[d.event], `${d.id}: torneo`);
    assert.ok(d.legend && d.champion, `${d.id}: Leyenda y Campeón`);
    const main = Object.values(d.main).reduce((a, b) => a + b, 0) + 1;
    const runes = Object.values(d.runes).reduce((a, b) => a + b, 0);
    assert.ok(main >= MAIN_SIZE, `${d.id}: ${main} en el principal`);
    assert.equal(runes, RUNES, `${d.id}: runas`);
    assert.ok(d.battlefields.length <= BATTLEFIELDS, `${d.id}: campos`);
  }
  // Casi todas las cartas deben existir (si cards.json va por detrás, la app oculta ese mazo).
  const known = meta.decks.filter((d) => Object.keys(usage(d)).every((id) => byId.has(id)));
  assert.ok(known.length >= meta.decks.length * 0.9);
});

test('splitLegal: fuera los que llevan una carta baneada (desde su fecha) o rompen las reglas', () => {
  const meta = sampleMeta();
  const rhasa = named('Rhasa the Sunderer'); // Caos, baneada desde el 23 de noviembre de 2026
  meta.decks[1] = { ...meta.decks[1], main: { ...meta.decks[1].main, [rhasa.id]: 1 } };
  const decks = metaDecks(meta, byId); // a, b (con Rhasa), c (Jinx con la Leyenda de Ahri: fuera de dominios)
  const before = splitLegal(decks, { byId, now: BEFORE_RADIANCE });
  assert.deepEqual(before.legal.map((d) => d.id), ['a', 'b']);
  assert.deepEqual(before.illegal.map((d) => d.id), ['c']);
  const after = splitLegal(decks, { byId, now: AFTER_RADIANCE });
  assert.deepEqual(after.legal.map((d) => d.id), ['a']);
  assert.deepEqual(after.illegal.map((d) => d.id), ['b', 'c']);
});
