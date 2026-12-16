// Actualizar un mazo con una lista y juntar mazos (web/js/deckmerge.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateDeckCards, mergeDecks, moveMatches, sameCards, snapshotOf, firstMatchAt } from '../web/js/deckmerge.js';
import { jinxDeck } from './helpers.js';

const DAY = 86400000;
const T0 = Date.UTC(2026, 10, 1);

/** El mazo de Jinx cambiando las copias de su primera carta (para tener dos listas distintas). */
function changed(deck, n = 2) {
  const [id] = Object.keys(deck.main);
  return { ...deck, main: { ...deck.main, [id]: n } };
}
const match = (id, deck, day) => ({ id, deck, at: T0 + day * DAY });

test('sameCards: no importa el orden ni las copias a 0', () => {
  const a = jinxDeck();
  const b = { ...a, main: Object.fromEntries(Object.entries(a.main).reverse()), battlefields: [...a.battlefields].reverse(), sideboard: { x: 0 } };
  assert.ok(sameCards(a, b));
  assert.ok(!sameCards(a, changed(a)));
});

test('actualizar con una lista: cambia las cartas y conserva id, nombre, notas y versiones', () => {
  const deck = { ...jinxDeck(), id: 'mel', name: 'Mel', notes: 'mis notas' };
  const now = T0 + 10 * DAY;
  const out = updateDeckCards(deck, changed(deck), { matches: [match('p1', 'mel', 3), match('p2', 'otro', 1)], now, note: 'Lista importada' });
  assert.equal(out.id, 'mel');
  assert.equal(out.name, 'Mel');
  assert.equal(out.notes, 'mis notas');
  assert.ok(sameCards(out, changed(deck)));
  assert.equal(out.versions.length, 2, 'lo de antes (v1) y lo nuevo (v2)');
  assert.ok(sameCards(out.versions[0].deck, deck));
  assert.equal(out.versions[0].at, T0 + 3 * DAY, 'v1 desde su primera partida');
  assert.equal(out.versions[1].at, now);
  assert.equal(out.versions[1].note, 'Lista importada');
  assert.equal(deck.versions, undefined, 'no toca el mazo que se pasa');
});

test('actualizar un mazo que ya tenía versiones: solo añade la nueva; con las mismas cartas no cambia nada', () => {
  const deck = { ...jinxDeck(), id: 'mel', versions: [{ id: 'v1', at: T0, note: '', deck: snapshotOf(jinxDeck()) }] };
  const out = updateDeckCards(deck, changed(deck), { now: T0 + DAY });
  assert.deepEqual(out.versions.map((v) => v.id).slice(0, 1), ['v1']);
  assert.equal(out.versions.length, 2);
  assert.equal(updateDeckCards(deck, jinxDeck()), deck);
});

test('sin partidas, la versión de antes queda justo antes de la nueva', () => {
  const deck = { ...jinxDeck(), id: 'mel' };
  const out = updateDeckCards(deck, changed(deck), { now: T0 });
  assert.equal(out.versions[0].at, T0 - 1);
});

test('juntar: el que se queda conserva sus cartas, y cada mazo es una versión desde su primera partida', () => {
  const v1 = { ...changed(jinxDeck(), 1), id: 'v1', name: 'Mel v1', notes: 'notas v1' };
  const v2 = { ...changed(jinxDeck(), 2), id: 'v2', name: 'Mel v2' };
  const v3 = { ...jinxDeck(), id: 'v3', name: 'Mel v3', notes: 'notas v3' };
  const matches = [match('a', 'v1', 1), match('b', 'v1', 2), match('c', 'v2', 5), match('d', 'v3', 9), match('e', 'otro', 0)];
  const out = mergeDecks(v3, [v2, v1], { matches, now: T0 + 20 * DAY });
  assert.equal(out.id, 'v3');
  assert.equal(out.name, 'Mel v3');
  assert.ok(sameCards(out, v3));
  assert.deepEqual(out.versions.map((v) => v.at), [T0 + DAY, T0 + 5 * DAY, T0 + 9 * DAY], 'por fecha');
  assert.deepEqual(out.versions.map((v) => v.note), ['«Mel v1»', '«Mel v2»', '']);
  assert.ok(sameCards(out.versions[2].deck, v3), 'la última versión es el mazo final');
  assert.equal(out.notes, 'notas v3\n\n— Notas de «Mel v1» —\nnotas v1');

  const moved = moveMatches(matches, ['v1', 'v2'], 'v3');
  assert.equal(moved, 3);
  assert.deepEqual(matches.map((m) => m.deck), ['v3', 'v3', 'v3', 'v3', 'otro']);
  assert.equal(firstMatchAt('v3', matches), T0 + DAY);
});

test('juntar: el mazo final va el último aunque sus partidas empiecen antes', () => {
  const old = { ...changed(jinxDeck()), id: 'old', name: 'Viejo' };
  const fin = { ...jinxDeck(), id: 'fin', name: 'Final' };
  const out = mergeDecks(fin, [old], { matches: [match('a', 'fin', 1), match('b', 'old', 4)] });
  assert.ok(sameCards(out.versions.at(-1).deck, fin));
  assert.equal(out.versions.at(-1).at, T0 + 4 * DAY + 1);
});

test('juntar: se conservan las versiones que ya tenían, con el nombre de su mazo, y como máximo 20', () => {
  const old = { ...jinxDeck(), id: 'old', name: 'Viejo', versions: [{ id: 'x', at: T0, note: 'primera', deck: snapshotOf(jinxDeck()) }] };
  const fin = { ...changed(jinxDeck()), id: 'fin', name: 'Final' };
  const out = mergeDecks(fin, [old], { now: T0 + DAY });
  assert.deepEqual(out.versions.map((v) => v.note), ['«Viejo»: primera', '']);
  const many = { ...old, versions: Array.from({ length: 25 }, (_, i) => ({ id: `v${i}`, at: T0 + i, note: '', deck: snapshotOf(jinxDeck()) })) };
  const capped = mergeDecks(fin, [many], { now: T0 + DAY });
  assert.equal(capped.versions.length, 20);
  assert.ok(sameCards(capped.versions.at(-1).deck, fin));
});
