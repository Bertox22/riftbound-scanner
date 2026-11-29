// Filtros de Colección sin nada de la página, para poder probarlos: qué cartas pasan, qué etiquetas
// se ven bajo el buscador y cómo se leen los filtros de antes (un solo valor por categoría).
//
// Set, tipo, dominio y rareza admiten varias opciones: dentro de una categoría vale cualquiera de las
// marcadas (Furia o Calma) y entre categorías se cumplen todas (Furia o Calma, y además Rara).

import { matchesType } from './ui.js';

/** Categorías con varias opciones, en el orden en que se ven. */
export const MULTI_KEYS = ['set', 'type', 'domain', 'rarity'];

export const FILTER_DEFAULTS = Object.freeze({ set: [], type: [], domain: [], rarity: [], owned: true, errata: false, banned: false });

/** Filtros como al principio (listas nuevas: se pueden cambiar sin tocar los de otro). */
export function defaultFilters() {
  return { ...FILTER_DEFAULTS, set: [], type: [], domain: [], rarity: [] };
}

/** Una categoría como lista: '' o null (antes, «todos») es vacía; 'Fury' (un valor de antes) es ['Fury']. */
export function toList(v) {
  if (Array.isArray(v)) return [...new Set(v.filter((x) => typeof x === 'string' && x))];
  return typeof v === 'string' && v ? [v] : [];
}

/** Filtros completos a partir de unos guardados o pasados (de antes o de ahora); lo que falte, por defecto. */
export function normalizeFilters(saved = {}) {
  const f = defaultFilters();
  if (!saved || typeof saved !== 'object') return f;
  for (const k of MULTI_KEYS) if (k in saved) f[k] = toList(saved[k]);
  for (const k of ['owned', 'errata', 'banned']) if (typeof saved[k] === 'boolean') f[k] = saved[k];
  return f;
}

/** La lista con el valor añadido o quitado (sin repetir). */
export function toggleValue(list, value, on = !list.includes(value)) {
  const rest = list.filter((x) => x !== value);
  return on ? [...rest, value] : rest;
}

/**
 * ¿Pasa la carta los filtros? `has` dice si la tengo (o si sigue a la vista aunque ya no la tenga) y
 * `banned` si está baneada: así esto no depende de la colección ni de la fecha.
 */
export function cardMatches(card, f, { has = () => true, banned = () => false } = {}) {
  return (!f.owned || has(card)) &&
    (!f.errata || !!card.errata) &&
    (!f.banned || !!banned(card)) &&
    (!f.set.length || f.set.includes(card.set)) &&
    (!f.type.length || f.type.some((t) => matchesType(card, t))) &&
    (!f.domain.length || f.domain.some((d) => (card.domain || []).includes(d))) &&
    (!f.rarity.length || f.rarity.includes(card.rarity));
}

/**
 * Etiquetas de los filtros activos, una por opción marcada: [{ key, value, label }]. `labels[key][value]`
 * da el texto («Furia»); si no hay, el valor tal cual. El orden de las cartas no cuenta: no quita ninguna.
 */
export function activeFilters(f, labels = {}) {
  const out = [];
  for (const k of MULTI_KEYS) for (const v of f[k]) out.push({ key: k, value: v, label: labels[k]?.[v] ?? v });
  if (!f.owned) out.push({ key: 'owned', value: false, label: 'Todas las cartas' });
  if (f.errata) out.push({ key: 'errata', value: true, label: 'Con errata' });
  if (f.banned) out.push({ key: 'banned', value: true, label: 'Baneadas' });
  return out;
}

/** Filtros sin esa etiqueta (la ✕): quita esa opción de su categoría o vuelve el interruptor a como estaba. */
export function removeFilter(f, { key, value }) {
  const out = normalizeFilters(f);
  if (MULTI_KEYS.includes(key)) out[key] = out[key].filter((x) => x !== value);
  else out[key] = FILTER_DEFAULTS[key];
  return out;
}

/** Texto del botón de una categoría en el ordenador: «Todos los sets», «Furia», «Furia, Calma» o «3 dominios». */
export function summaryText(values, labels = {}, { all, many }) {
  if (!values.length) return all;
  const names = values.map((v) => labels[v] ?? v);
  return values.length <= 2 ? names.join(', ') : `${values.length} ${many}`;
}
