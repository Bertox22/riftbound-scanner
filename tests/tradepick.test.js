// Proponer un intercambio (web/js/tradepick.js): qué cartas encajan con una lista «Busco» y el orden
// en que salen para elegir (primero las que encajan, después el resto de la A a la Z).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wantOf, fitsWant, sortForTrade, collectionMap } from '../web/js/tradepick.js';

const card = (id, name) => ({ id, name });
const cards = [card('c3', 'Zed'), card('c1', 'Ahri'), card('c2', 'Mordekaiser'), card('c4', 'Garen')];
const want = (...keys) => new Map(keys.map((k) => [k, 1]));
const haveOf = (col) => (id) => col.get(id);

test('wantOf distingue «me vale cualquiera» de «solo foil»', () => {
  const w = want('c1|0', 'c2|1');
  assert.equal(wantOf(w, 'c1'), 'any');
  assert.equal(wantOf(w, 'c2'), 'foil');
  assert.equal(wantOf(w, 'c3'), null);
  assert.equal(wantOf(want('c1|0', 'c1|1'), 'c1'), 'any');
});

test('fitsWant: quien busca solo foil no se conforma con una normal', () => {
  const w = want('c1|0', 'c2|1');
  assert.ok(fitsWant(w, 'c1', { n: 1, f: 0 }));
  assert.ok(fitsWant(w, 'c1', { n: 0, f: 1 }));
  assert.ok(!fitsWant(w, 'c2', { n: 3, f: 0 }));
  assert.ok(fitsWant(w, 'c2', { n: 0, f: 1 }));
  assert.ok(!fitsWant(w, 'c3', { n: 2, f: 2 }));
  assert.ok(!fitsWant(w, 'c1', undefined), 'sin copias no encaja');
  assert.ok(!fitsWant(w, 'c1', { n: 0, f: 0 }));
});

test('primero las que encajan (A-Z) y después el resto (A-Z)', () => {
  const col = new Map(cards.map((c) => [c.id, { n: 1, f: 0 }]));
  const { cards: sorted, matches } = sortForTrade(cards, want('c3|0', 'c2|0'), haveOf(col));
  assert.deepEqual(sorted.map((c) => c.name), ['Mordekaiser', 'Zed', 'Ahri', 'Garen']);
  assert.deepEqual([...matches].sort(), ['c2', 'c3']);
});

test('sin coincidencias, todo de la A a la Z', () => {
  const col = new Map(cards.map((c) => [c.id, { n: 1, f: 0 }]));
  const { cards: sorted, matches } = sortForTrade(cards, new Map(), haveOf(col));
  assert.deepEqual(sorted.map((c) => c.name), ['Ahri', 'Garen', 'Mordekaiser', 'Zed']);
  assert.equal(matches.size, 0);
});

test('una «solo foil» de la que solo hay normales no sube arriba', () => {
  const col = new Map([['c1', { n: 1, f: 0 }], ['c2', { n: 2, f: 0 }], ['c3', { n: 0, f: 1 }], ['c4', { n: 1, f: 0 }]]);
  const { cards: sorted, matches } = sortForTrade(cards, want('c2|1', 'c3|1'), haveOf(col));
  assert.deepEqual(sorted.map((c) => c.id), ['c3', 'c1', 'c4', 'c2']);
  assert.deepEqual([...matches], ['c3']);
});

test('no cambia la lista que recibe', () => {
  const copy = [...cards];
  sortForTrade(cards, want('c4|0'), () => ({ n: 1, f: 0 }));
  assert.deepEqual(cards, copy);
});

test('collectionMap pasa las filas de la nube a { n, f } y quita las de 0', () => {
  const col = collectionMap([
    { card_id: 'a', normal: 2, foil: 0 },
    { card_id: 'b', normal: 0, foil: 1 },
    { card_id: 'c', normal: 0, foil: 0 },
  ]);
  assert.deepEqual([...col], [['a', { n: 2, f: 0 }], ['b', { n: 0, f: 1 }]]);
  assert.equal(collectionMap(null).size, 0);
});
