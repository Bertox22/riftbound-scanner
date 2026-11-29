// Filtros de Colección: varias opciones en una categoría (O) y varias categorías a la vez (Y).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cards } from './helpers.js';
import { cardMatches, normalizeFilters, defaultFilters, toggleValue, activeFilters, removeFilter, summaryText, toList } from '../web/js/colfilter.js';

const all = { owned: false };
const pass = (f) => cards.filter((c) => cardMatches(c, normalizeFilters({ ...all, ...f })));

test('sin filtros pasan todas las cartas', () => {
  assert.equal(pass({}).length, cards.length);
});

test('dentro de una categoría vale cualquiera de las marcadas', () => {
  const fury = pass({ domain: ['Fury'] });
  const calm = pass({ domain: ['Calm'] });
  const both = pass({ domain: ['Fury', 'Calm'] });
  assert.ok(fury.length && calm.length);
  assert.ok(both.every((c) => c.domain.includes('Fury') || c.domain.includes('Calm')));
  assert.equal(both.length, new Set([...fury, ...calm]).size);
  assert.ok(both.length > fury.length && both.length > calm.length);
});

test('entre categorías se cumplen todas', () => {
  const list = pass({ domain: ['Fury', 'Calm'], rarity: ['Rare', 'Epic'] });
  assert.ok(list.length);
  assert.ok(list.every((c) => (c.domain.includes('Fury') || c.domain.includes('Calm')) && ['Rare', 'Epic'].includes(c.rarity)));
  assert.equal(list.length, pass({ domain: ['Fury', 'Calm'] }).filter((c) => ['Rare', 'Epic'].includes(c.rarity)).length);
});

test('varios sets y varios tipos, con «Campeón» como tipo', () => {
  const sets = [...new Set(cards.map((c) => c.set))].slice(0, 2);
  assert.equal(pass({ set: sets }).length, cards.filter((c) => sets.includes(c.set)).length);
  const champs = pass({ type: ['Champion'] });
  assert.ok(champs.length && champs.every((c) => c.type === 'Unit' && c.supertype === 'Champion'));
  const mixed = pass({ type: ['Champion', 'Spell'] });
  assert.equal(mixed.length, champs.length + cards.filter((c) => c.type === 'Spell').length);
});

test('«Solo las que tengo», errata y baneadas siguen igual', () => {
  const mine = new Set(cards.slice(0, 5).map((c) => c.id));
  const f = normalizeFilters({});
  assert.equal(cards.filter((c) => cardMatches(c, f, { has: (x) => mine.has(x.id) })).length, 5);
  assert.ok(pass({ errata: true }).every((c) => c.errata));
  const banned = new Set([cards[0].id]);
  assert.deepEqual(cards.filter((c) => cardMatches(c, normalizeFilters({ ...all, banned: true }), { banned: (x) => banned.has(x.id) })), [cards[0]]);
});

test('los filtros de antes (un valor por categoría) se leen como listas', () => {
  assert.deepEqual(normalizeFilters({ set: 'OGN', type: '', domain: 'Fury', rarity: null, owned: false }),
    { ...defaultFilters(), set: ['OGN'], domain: ['Fury'], owned: false });
  assert.deepEqual(normalizeFilters(null), defaultFilters());
  assert.deepEqual(normalizeFilters({ domain: ['Fury', 'Fury', '', 3] }).domain, ['Fury']);
  assert.deepEqual(toList(undefined), []);
});

test('marcar, desmarcar y quitar con la ✕ una opción cada vez', () => {
  let d = toggleValue([], 'Fury');
  d = toggleValue(d, 'Calm');
  assert.deepEqual(d, ['Fury', 'Calm']);
  assert.deepEqual(toggleValue(d, 'Fury'), ['Calm']);
  assert.deepEqual(toggleValue(d, 'Calm', true), ['Fury', 'Calm']);

  const f = normalizeFilters({ domain: d, rarity: ['Rare'], owned: false, errata: true });
  const chips = activeFilters(f, { domain: { Fury: 'Furia', Calm: 'Calma' } });
  assert.deepEqual(chips.map((c) => c.label), ['Furia', 'Calma', 'Rare', 'Todas las cartas', 'Con errata']);
  const g = removeFilter(f, chips[0]);
  assert.deepEqual(g.domain, ['Calm']);
  assert.deepEqual(f.domain, ['Fury', 'Calm'], 'no cambia los filtros de antes');
  assert.equal(removeFilter(f, chips[3]).owned, true);
  assert.equal(removeFilter(f, chips[4]).errata, false);
  assert.equal(activeFilters(defaultFilters()).length, 0);
});

test('texto del botón de cada categoría', () => {
  const words = { all: 'Todos los dominios', many: 'dominios' };
  const es = { Fury: 'Furia', Calm: 'Calma', Mind: 'Mente' };
  assert.equal(summaryText([], es, words), 'Todos los dominios');
  assert.equal(summaryText(['Fury'], es, words), 'Furia');
  assert.equal(summaryText(['Fury', 'Calm'], es, words), 'Furia, Calma');
  assert.equal(summaryText(['Fury', 'Calm', 'Mind'], es, words), '3 dominios');
});
