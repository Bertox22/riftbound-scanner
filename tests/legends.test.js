// Leyendas por dominio (legendsByDomain de web/js/deckrules.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legendsByDomain } from '../web/js/deckrules.js';
import { cards } from './helpers.js';

const pairs = legendsByDomain(cards);
const all = pairs.flatMap((p) => p.legends);

test('15 parejas de dominios y cada Leyenda una sola vez', () => {
  assert.equal(pairs.length, 15);
  const keys = all.map((l) => l.key.toLowerCase());
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(all.reduce((n, l) => n + l.prints.length, 0), cards.filter((c) => c.type === 'Legend').length);
});

test('las variantes se juntan y se enseña la impresión Rare', () => {
  const ahri = all.find((l) => l.key === 'Ahri - Nine-Tailed Fox');
  assert.equal(ahri.card.rarity, 'Rare');
  assert.ok(ahri.prints.length > 1);
  assert.equal(all.filter((l) => /rek'sai/i.test(l.key)).length, 1);
  assert.ok(!all.some((l) => /\((Metal|Signature)\)|Starter$/.test(l.key)));
});

test('cada Leyenda está en la pareja de sus dos dominios', () => {
  for (const p of pairs) for (const l of p.legends) assert.deepEqual([...l.card.domain].sort(), [...p.domains].sort());
});
