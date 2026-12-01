// Leyendas por dominio: todas las Leyendas del juego agrupadas por su pareja de dominios, para consultarlas
// (botón «Leyendas» en Mazos). Sale de cards.json, así que las Leyendas nuevas aparecen solas.
// La agrupación (sin DOM) es legendsByDomain de deckrules.js.

import { $, el, cardImg, DOMAIN_ES } from './ui.js';
import { store } from './store.js';
import { legendsByDomain, DOMAINS } from './deckrules.js';

let ctx; // { cards, openCard }
let pairs = null;

const chip = (d) => el('span', { class: 'dom-chip', dataset: { d }, text: DOMAIN_ES[d] || d });

export function openLegends() {
  const dlg = $('#picker-dialog');
  pairs ??= legendsByDomain(ctx.cards);
  let only = ''; // un dominio: solo las parejas que lo llevan

  const tile = (l) => {
    const have = l.prints.some((id) => store.owned(id) > 0);
    const [champ, title] = l.key.split(/\s+-\s+/);
    return el('li', { class: 'legend-tile' },
      el('button', { class: 'tile-img', type: 'button', title: `Ver ${l.key}`, onclick: () => ctx.openCard(l.card) },
        cardImg(l.card)),
      el('strong', { text: champ }),
      el('span', { class: 'muted small', text: title || '' }),
      have && el('span', { class: 'legend-have', title: 'La tienes en tu colección', text: '✓ La tienes' }));
  };

  const panel = (p) => el('section', { class: 'legend-pair', style: `--d1: var(--dom-${p.domains[0].toLowerCase()}); --d2: var(--dom-${p.domains[1].toLowerCase()})` },
    el('header', {},
      chip(p.domains[0]), el('span', { class: 'muted', 'aria-hidden': 'true', text: '+' }), chip(p.domains[1]),
      el('span', { class: 'muted small grow-left', text: `${p.legends.length} Leyenda${p.legends.length === 1 ? '' : 's'}` })),
    p.legends.length
      ? el('ul', { class: 'legend-grid' }, p.legends.map(tile))
      : el('p', { class: 'muted small', text: 'Aún no hay ninguna Leyenda con estos dominios.' }));

  const draw = () => {
    if (dlg.dataset.view !== 'legends') return;
    const total = pairs.reduce((n, p) => n + p.legends.length, 0);
    const shown = only ? pairs.filter((p) => p.domains.includes(only)) : pairs;
    const scroll = dlg.scrollTop;
    dlg.replaceChildren(
      el('div', { class: 'dialog-head' },
        el('h2', { text: 'Leyendas por dominio' }),
        el('button', { class: 'icon-btn', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
      el('p', { class: 'muted small', text: `Las ${total} Leyendas del juego según sus dos dominios (sin contar las variantes). Toca una para ver la carta.` }),
      el('div', { class: 'legend-filter', role: 'group', 'aria-label': 'Filtrar por dominio' },
        ['', ...DOMAINS].map((d) => el('button', {
          class: only === d ? 'active' : '', type: 'button', 'aria-pressed': String(only === d),
          dataset: d ? { d } : {}, onclick: () => { only = d; draw(); },
        }, d ? DOMAIN_ES[d] : 'Todos'))),
      el('div', { class: 'legend-pairs' }, shown.map(panel)));
    dlg.scrollTop = scroll;
  };

  dlg.dataset.view = 'legends';
  dlg.classList.add('legends-sheet'); // más ancha en el PC
  draw();
  dlg.scrollTop = 0;
  // Al cerrarla se quita la clase (se mira el atributo open, como en decks.js y back.js).
  const watch = new MutationObserver(() => {
    if (dlg.open && dlg.dataset.view === 'legends') return;
    watch.disconnect();
    dlg.classList.remove('legends-sheet');
  });
  if (!dlg.open) dlg.showModal();
  watch.observe(dlg, { attributes: true, attributeFilter: ['open', 'data-view'] });
}

export function initLegends(context) {
  ctx = context;
  $('#btn-legends').addEventListener('click', openLegends);
}
