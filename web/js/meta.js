// Mazos meta: los mazos que han quedado arriba en torneos recientes (web/data/meta.json, lo genera cada
// noche tools/meta_decks.py desde riftbound.gg). Qué Leyendas dominan, cada lista con cuánto tienes de
// ella y lo que cuesta lo que falta, buscar por carta, jugador o torneo, y copiarla a tus mazos.
// La lógica (sin DOM) está en metarules.js.

import { $, el, toast, cardImg, DOMAIN_ES } from './ui.js';
import { eur } from './prices.js';
import { legendKey, champTag } from './deckrules.js';
import { metaDecks, metaLegends, filterMeta, placeText, splitLegal } from './metarules.js';
import { missingFor, missingDetails, copyToMyDecks, copyDeckList } from './decks.js';
import { deckSections } from './profile.js';
import { openTestHand } from './testhand.js';

let ctx; // { cards, byId, openCard }
let loading = null; // la promesa de meta.json (se pide una vez, al abrir)
const PAGE = 20;
const LEGENDS_SHOWN = 8;
const SOURCE = 'https://riftbound.gg/tournaments/';

/** Los mazos meta: { updated, days, events, decks } (decks ya preparados con metaDecks). */
export function loadMeta() {
  loading ??= fetch('data/meta.json', { cache: 'no-cache' }) // cambia cada noche: que el navegador pregunte, como prices.json
    .then((r) => { if (!r.ok) throw new Error(`meta.json: HTTP ${r.status}`); return r.json(); })
    .then((m) => ({ ...m, decks: metaDecks(m, ctx.byId) }))
    .catch((err) => { loading = null; throw err; }); // otra vez al volver a abrir (p. ej. sin conexión)
  return loading;
}

const dateText = (iso, year = false) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
const domains = (legend) => legend.domain.map((d) => DOMAIN_ES[d] || d).join(' / ');
const eventLine = (d) => `${d.event.name} · ${d.event.players} jugadores · ${dateText(d.event.date)}`;

/** Nombre de un mazo meta (no tienen nombre propio): «Akali · 1.º Torneo X». */
export const metaName = (d) => `${champTag(d.legendCard) ?? legendKey(d.legendCard)} · ${placeText(d.place)} ${d.event.name}`;

/** Copia un mazo meta a tus mazos, con su origen en las notas. Devuelve false si no cabe. */
export function metaCopy(d) {
  const notes = `${placeText(d.place)} de ${d.event.players} en «${d.event.name}» (${dateText(d.event.date, true)}), jugado por ${d.player || 'un jugador anónimo'}.\n`
    + `Lista de riftbound.gg: ${SOURCE}${d.event.slug}`;
  return copyToMyDecks(d, 'riftbound.gg', { name: metaName(d), notes });
}

/**
 * Abre la hoja de mazos meta. filter: { legend (legendKey), q, sort } para abrirla ya filtrada (p. ej.
 * desde «¿Qué mazos puedo montar?»).
 */
export function openMeta(filter = {}) {
  const dlg = $('#picker-dialog');
  const state = { legend: '', q: '', sort: 'recent', ...filter };
  let meta = null, error = null, limit = PAGE, opened = null, allLegends = false, viewing = null;
  let decksOk = [], hidden = 0; // solo se enseñan los legales hoy; hidden: cuántos se quedan fuera
  const progressCache = new Map();
  const progress = (d) => {
    if (!progressCache.has(d)) progressCache.set(d, missingFor(d));
    return progressCache.get(d);
  };

  const head = (title, back) => el('div', { class: 'dialog-head' },
    back && el('button', { class: 'btn ghost small', onclick: back }, '← Volver'),
    el('h2', { text: title }),
    el('button', { class: 'icon-btn', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕'));

  const copyButton = (d, cls = 'btn primary small') => el('button', {
    class: cls, onclick: () => { if (metaCopy(d)) { dlg.close(); toast('Mazo copiado a tus mazos'); } },
  }, 'Copiar a mis mazos');
  const listButton = (d) => el('button', { class: 'btn ghost small', onclick: () => copyDeckList(d, metaName(d)) }, 'Copiar lista');

  // ---- Una lista entera ----
  const drawDeck = (d) => {
    const p = progress(d);
    dlg.replaceChildren(...[
      head(champTag(d.legendCard) ?? legendKey(d.legendCard), () => { viewing = null; draw(); }),
      el('p', { class: 'muted small', text: `${placeText(d.place)} · ${d.player || 'Anónimo'} · ${eventLine(d)}` }),
      p.banned.length > 0 && el('p', { class: 'small danger', text: `No legal hoy: lleva ${p.banned.map((c) => c.name).join(', ')} (baneada${p.banned.length === 1 ? '' : 's'}).` }),
      missingDetails(p, { okText: '✓ Tienes todas las cartas de este mazo en tu colección.' }),
      el('div', { class: 'actions' },
        copyButton(d),
        listButton(d),
        el('button', { class: 'btn ghost small', onclick: () => openTestHand(d, ctx.byId) }, 'Mano de prueba'),
        el('a', { class: 'btn ghost small', href: SOURCE + d.event.slug, target: '_blank', rel: 'noopener' }, 'Ver el torneo')),
      ...deckSections(d),
    ].filter(Boolean));
    dlg.scrollTop = 0;
  };

  // ---- La lista de mazos ----
  const legendRow = (r, most) => {
    const active = state.legend === r.key;
    return el('button', {
      class: `meta-legend${active ? ' active' : ''}`, type: 'button', 'aria-pressed': String(active),
      title: active ? 'Ver todas las Leyendas' : `Ver solo los mazos de ${champTag(r.legend) ?? r.key}`,
      onclick: () => { state.legend = active ? '' : r.key; limit = PAGE; opened = null; draw(); },
    },
    cardImg(r.legend, 'thumb small'),
    el('span', { class: 'grow' },
      el('strong', { text: champTag(r.legend) ?? r.key }),
      el('span', { class: 'rate-bar' }, el('span', { style: `width:${Math.round((100 * r.decks) / most)}%` })), // relativa a la más jugada
      el('span', { class: 'muted small', text: `${r.share} % · ${r.decks} mazo${r.decks === 1 ? '' : 's'}${r.wins ? ` · ${r.wins} victoria${r.wins === 1 ? '' : 's'}` : ''}` })));
  };

  const deckRow = (d) => {
    const isOpen = opened === d;
    const p = progress(d);
    return el('li', { class: `build-row${isOpen ? ' open' : ''}` },
      el('button', { class: 'build-head', type: 'button', 'aria-expanded': String(isOpen), onclick: () => { opened = isOpen ? null : d; draw(); } },
        cardImg(d.legendCard, 'thumb small'),
        el('span', { class: 'grow' },
          el('span', { class: 'build-title' },
            el('span', { class: `place-tag${d.place === 1 ? ' first' : ''}`, text: placeText(d.place) }),
            el('strong', { text: champTag(d.legendCard) ?? legendKey(d.legendCard) }),
            el('span', { class: 'muted small', text: d.player || '' }),
            p.banned.length > 0 && el('span', { class: 'illegal-tag', title: `Lleva cartas baneadas: ${p.banned.map((c) => c.name).join(', ')}`, text: 'No legal' })),
          el('span', { class: 'muted small build-source', title: eventLine(d), text: eventLine(d) }),
          el('span', { class: 'rate-bar' }, el('span', { style: `width:${p.pct}%` })),
          el('span', { class: `small ${p.count ? '' : 'ok'}`, text: p.count
            ? `Tienes el ${p.pct} % · faltan ${p.count} carta${p.count === 1 ? '' : 's'}${p.cost ? ` · ≈ ${eur(p.cost)}` : ''}`
            : '✓ Lo tienes entero' })),
        el('span', { class: 'chev', 'aria-hidden': 'true', text: isOpen ? '−' : '+' })),
      isOpen && el('div', { class: 'build-detail' },
        el('p', { class: 'muted small', text: domains(d.legendCard) }),
        missingDetails(p, { open: p.count > 0 && p.count <= 12, okText: '✓ Tienes todas las cartas de este mazo.' }),
        el('div', { class: 'actions' },
          el('button', { class: 'btn ghost small', onclick: () => { viewing = d; drawDeck(d); } }, 'Ver lista'),
          copyButton(d, 'btn ghost small'),
          listButton(d),
          el('button', { class: 'btn ghost small', onclick: () => openTestHand(d, ctx.byId) }, 'Mano de prueba'))));
  };

  const draw = () => {
    if (dlg.dataset.view !== 'meta') return; // se cerró o se abrió otra hoja mientras se leía
    if (viewing) return drawDeck(viewing);
    if (!meta) {
      dlg.replaceChildren(head('Mazos meta'), el('p', { class: 'muted', text: error
        ? 'No se pudieron leer los mazos meta. Hace falta conexión la primera vez; después se guardan para verlos sin ella.'
        : 'Cargando los mazos de torneos…' }));
      return;
    }
    const legends = metaLegends(decksOk);
    const decks = filterMeta(decksOk, state, { byId: ctx.byId, progress });
    const chosen = legends.find((r) => r.key === state.legend);
    const shown = allLegends || chosen && legends.indexOf(chosen) >= LEGENDS_SHOWN ? legends : legends.slice(0, LEGENDS_SHOWN);
    const search = el('input', {
      type: 'search', placeholder: 'Buscar carta, jugador o torneo…', value: state.q, 'aria-label': 'Buscar en los mazos meta',
      oninput: (e) => {
        state.q = e.target.value; limit = PAGE; opened = null;
        const pos = e.target.selectionStart;
        draw();
        const again = dlg.querySelector('.meta-filters input[type=search]');
        again.focus();
        again.setSelectionRange(pos, pos);
      },
    });
    dlg.replaceChildren(...[
      head('Mazos meta'),
      el('p', { class: 'muted small', text: `Los primeros puestos de ${meta.events.length} torneos de los últimos ${meta.days} días, con cuánto tienes de cada lista y lo que costaría lo que falta. Fuente: riftbound.gg · actualizado el ${dateText(meta.updated)}.` }),
      hidden > 0 && el('p', { class: 'muted small', text: `No salen ${hidden === 1 ? '1 mazo que ya no es legal' : `${hidden} mazos que ya no son legales`} (llevan cartas baneadas después del torneo o no cumplen las reglas).` }),
      el('h3', { class: 'stats-title', text: 'Leyendas más jugadas' }),
      legends.length > 0 && el('div', { class: 'meta-legends' }, shown.map((r) => legendRow(r, legends[0].decks))),
      legends.length > LEGENDS_SHOWN && el('button', { class: 'link small', onclick: () => { allLegends = !allLegends; draw(); } },
        allLegends ? 'Ver menos' : `Ver las ${legends.length} Leyendas`),
      el('div', { class: 'filter-row meta-filters' },
        search,
        el('select', { 'aria-label': 'Ordenar', onchange: (e) => { state.sort = e.target.value; limit = PAGE; draw(); } },
          [['recent', 'Más recientes'], ['place', 'Mejor puesto'], ['owned', 'Los que más tengo']]
            .map(([v, t]) => el('option', { value: v, text: t, selected: state.sort === v })))),
      chosen && el('p', { class: 'small meta-chosen' },
        `Solo ${champTag(chosen.legend) ?? chosen.key} (${chosen.decks}). `,
        el('button', { class: 'link small', onclick: () => { state.legend = ''; limit = PAGE; draw(); } }, 'Ver todas')),
      decks.length
        ? el('ul', { class: 'build-list' }, decks.slice(0, limit).map(deckRow))
        : el('p', { class: 'muted', text: 'Ningún mazo meta con ese filtro.' }),
      decks.length > limit && el('button', { class: 'btn ghost small more', onclick: () => { limit += PAGE; draw(); } }, `Mostrar más (${decks.length - limit})`),
    ].filter(Boolean));
  };

  dlg.dataset.view = 'meta';
  draw();
  if (!dlg.open) dlg.showModal();
  loadMeta().then((m) => {
    meta = m;
    const { legal, illegal } = splitLegal(m.decks, { byId: ctx.byId });
    decksOk = legal;
    hidden = illegal.length;
  }, (err) => { console.warn(err); error = err; }).then(draw);
}

export function initMeta(context) {
  ctx = context;
  $('#btn-meta').addEventListener('click', () => openMeta());
}
