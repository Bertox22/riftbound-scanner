// Actualizar un mazo con una lista importada y juntar varios mazos en uno, sin nada de la interfaz
// (se prueba en tests/deckmerge.test.js).
//
// Las versiones de un mazo son fotos con fecha ({ id, at, note, deck }): las partidas caen en la versión
// que estaba vigente en su fecha (ver «Notas y versiones» en decks.js). Por eso:
//   - Al actualizar un mazo con una lista, lo que tenía pasa a ser una versión y lo nuevo, otra desde hoy:
//     las partidas de antes se quedan con la lista de antes.
//   - Al juntar mazos («Mel v1», «Mel v3»…), las partidas de todos pasan al que se queda y cada mazo
//     juntado entra como versión desde su primera partida, así que se sigue viendo cómo le fue a cada uno.

export const MAX_VERSIONS = 20;
export const MAX_NOTES = 4000;

const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

/** La foto de un mazo que guarda una versión: solo las cartas. */
export const snapshotOf = (d) => structuredClone({
  legend: d.legend ?? null, champion: d.champion ?? null, main: d.main ?? {}, runes: d.runes ?? {},
  battlefields: d.battlefields ?? [], sideboard: d.sideboard ?? {},
});

/** Texto comparable de una foto (sin depender del orden de las claves ni de copias a 0). */
function key(d) {
  const s = snapshotOf(d);
  const bag = (o) => Object.entries(o).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([s.legend, s.champion, bag(s.main), bag(s.runes), [...s.battlefields].sort(), bag(s.sideboard)]);
}

/** ¿Tienen las dos fotos las mismas cartas? */
export const sameCards = (a, b) => key(a) === key(b);

/** Fecha de la primera partida de un mazo, o null si no tiene. */
export function firstMatchAt(deckId, matches) {
  let first = null;
  for (const m of matches) if (m.deck === deckId && (first == null || m.at < first)) first = m.at;
  return first;
}

const trim = (versions, max) => (versions.length > max ? versions.slice(-max) : versions);

/**
 * El mazo con las cartas de `incoming` (lo importado), conservando id, nombre, notas y partidas.
 * Si no tenía versiones, lo de antes se guarda como v1 (desde su primera partida) para que esas partidas
 * no se cuenten con la lista nueva; lo nuevo entra como versión desde `now`, con la nota `note`.
 * Devuelve el mazo nuevo (no toca el que se pasa). Si las cartas son las mismas, lo devuelve igual.
 */
export function updateDeckCards(deck, incoming, { matches = [], now = Date.now(), note = '', maxVersions = MAX_VERSIONS } = {}) {
  if (sameCards(deck, incoming)) return deck;
  const versions = [...(deck.versions ?? [])];
  if (!versions.length) {
    const first = firstMatchAt(deck.id, matches);
    versions.push({ id: newId(), at: Math.min(first ?? now - 1, now - 1), note: 'Antes de actualizarlo con una lista', deck: snapshotOf(deck) });
  }
  versions.push({ id: newId(), at: now, note, deck: snapshotOf(incoming) });
  return { ...deck, ...snapshotOf(incoming), versions: trim(versions, maxVersions), updated: now };
}

/**
 * Junta en `target` los mazos `sources`: devuelve el mazo que se queda, con las cartas de `target` y, como
 * versiones, las de todos por orden de fecha. Cada mazo sin versiones entra como una, desde su primera
 * partida; los que ya tenían, con las suyas (la nota dice de qué mazo venían). La última versión es
 * siempre la de `target`. Las notas de los otros se añaden al final de las suyas.
 * Las partidas no se tocan aquí: hay que pasar a `target.id` las de los ids de `sources` (ver moveMatches).
 */
export function mergeDecks(target, sources, { matches = [], now = Date.now(), maxVersions = MAX_VERSIONS } = {}) {
  const entriesOf = (d) => {
    if (d.versions?.length) return d.versions.map((v) => ({ ...v, note: d === target ? v.note : `«${d.name}»${v.note ? `: ${v.note}` : ''}` }));
    const at = firstMatchAt(d.id, matches) ?? (d === target ? now : d.updated ?? now);
    return [{ id: newId(), at, note: d === target ? '' : `«${d.name}»`, deck: snapshotOf(d) }];
  };
  const others = sources.flatMap(entriesOf).sort((a, b) => a.at - b.at);
  const own = entriesOf(target).sort((a, b) => a.at - b.at);
  // Lo de `target` va después de lo de los otros: es el mazo final.
  const latest = others.at(-1)?.at ?? -Infinity;
  if (own.at(-1).at <= latest) own[own.length - 1] = { ...own.at(-1), at: latest + 1 };
  const versions = trim([...others, ...own].sort((a, b) => a.at - b.at), maxVersions);

  const extra = sources.filter((d) => d.notes?.trim()).map((d) => `— Notas de «${d.name}» —\n${d.notes.trim()}`);
  const notes = [target.notes?.trim(), ...extra].filter(Boolean).join('\n\n').slice(0, MAX_NOTES);
  return { ...target, versions, notes, updated: now };
}

/**
 * Pasa al mazo `targetId` las partidas de los mazos `sourceIds` (las cambia en la lista que se pasa).
 * Devuelve cuántas ha movido.
 */
export function moveMatches(matches, sourceIds, targetId) {
  const from = new Set(sourceIds);
  let moved = 0;
  for (const m of matches) {
    if (m.deck && from.has(m.deck)) { m.deck = targetId; moved += 1; }
  }
  return moved;
}
