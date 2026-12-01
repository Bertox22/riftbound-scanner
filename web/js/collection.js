// Colección: los filtros (en el móvil, en una hoja), la cuadrícula de cartas y exportar o importar.

import { store } from './store.js';
import { banInfo } from './bans.js';
import { exportCsv, exportExcel } from './export.js';
import { importBackup } from './backup.js';
import { unitPrice, entryValue, eur, VALUABLE_EUR } from './prices.js';
import { $, el, toast, cardImg, cardCode, download, foilBadge, banBadge, DOMAIN_ES, TYPE_ES, RARITY_ES } from './ui.js';
import { defaultFilters, normalizeFilters, cardMatches, activeFilters, removeFilter, toggleValue, summaryText } from './colfilter.js';

let cards, openCard;
let cardIndex; // id → posición en la lista de cartas (que ya va por set y número)

const col = { q: '', sort: 'set', desc: false, ...defaultFilters() };

// Cada orden empieza en su sentido natural (lo caro, lo que más tengo y lo que más vale, primero; el
// resto, de menor a mayor) y el botón de al lado lo da la vuelta.
const SORT_DESC_FIRST = new Set(['qty', 'price', 'value']);
const SORT_DIR_TEXT = { name: ['A → Z', 'Z → A'], set: ['Primero → último', 'Último → primero'] };
const DEFAULT_DIR_TEXT = ['Menor → mayor', 'Mayor → menor'];

function syncSortDir() {
  const [asc, desc] = SORT_DIR_TEXT[col.sort] || DEFAULT_DIR_TEXT;
  const btn = $('#col-sort-dir');
  btn.textContent = col.desc ? desc : asc;
  btn.title = `Cambiar a ${col.desc ? asc : desc}`;
  btn.setAttribute('aria-label', `Sentido del orden: ${col.desc ? desc : asc}. Pulsa para cambiarlo.`);
}

// ---------- Filtros ----------
// Set, tipo, dominio y rareza admiten varias opciones (la lógica está en colfilter.js). En el ordenador
// cada categoría es un botón que abre un desplegable con casillas; en el móvil los filtros van en una
// hoja que se abre con «Filtros (n)», con las opciones a la vista como chips, y los activos se ven bajo
// el buscador, uno por opción, y se quitan con la ✕. La hoja usa los mismos controles (se mueven dentro
// al abrirla y vuelven al cerrarla), así que no hay nada que sincronizar.
const TOGGLES = { owned: '#col-owned', errata: '#col-errata', banned: '#col-banned' };
const labels = { set: {}, type: {}, domain: {}, rarity: {} }; // valor → texto de cada opción
let colCount = 0; // cartas que salen con los filtros de ahora (para el botón de la hoja)

/** Deja la página como dicen los filtros: casillas, texto de cada botón e interruptores. */
function syncControls() {
  for (const box of document.querySelectorAll('#col-filter-panel .multi')) {
    const key = box.dataset.key;
    for (const input of box.querySelectorAll('input')) input.checked = col[key].includes(input.value);
    const btn = box.querySelector('.multi-btn');
    btn.querySelector('.multi-label').textContent = summaryText(col[key], labels[key], { all: box.dataset.all, many: box.dataset.many });
    btn.classList.toggle('on', col[key].length > 0);
  }
  for (const [k, sel] of Object.entries(TOGGLES)) $(sel).checked = col[k];
}

function setFilters(f) {
  Object.assign(col, normalizeFilters(f));
  syncControls();
  renderCollection();
}

const clearFilters = () => setFilters(defaultFilters());

function renderFilterBar() {
  const active = activeFilters(col, labels);
  const badge = $('#col-filters-btn .filters-count');
  badge.hidden = !active.length;
  badge.textContent = active.length;
  $('#col-filters-btn').setAttribute('aria-label', active.length ? `Filtros: ${active.length} activos` : 'Filtros');
  $('#col-chips').replaceChildren(...active.map((chip) => el('button', {
    class: 'filter-chip', type: 'button', title: `Quitar «${chip.label}»`, 'aria-label': `Quitar el filtro ${chip.label}`,
    onclick: () => setFilters(removeFilter(col, chip)),
  }, chip.label, el('span', { class: 'x', 'aria-hidden': 'true', text: '✕' }))));
  const dlg = $('#filters-dialog');
  if (!dlg.open) return;
  dlg.querySelector('.filters-apply').textContent = colCount === 1 ? 'Ver 1 carta' : `Ver ${colCount} cartas`;
  dlg.querySelector('.filters-clear').hidden = !active.length;
}

function openFilters() {
  closeMenus();
  const dlg = $('#filters-dialog');
  dlg.replaceChildren(
    el('div', { class: 'dialog-head' },
      el('h2', { id: 'filters-title', text: 'Filtros' }),
      el('button', { class: 'link filters-clear', type: 'button', onclick: clearFilters }, 'Quitar todos')),
    $('#col-filter-panel'),
    el('button', { class: 'btn primary filters-apply', type: 'button', onclick: () => dlg.close() }),
  );
  dlg.showModal();
  renderFilterBar();
}

/** Cierra los desplegables abiertos (menos `except`). */
function closeMenus(except = null) {
  for (const box of document.querySelectorAll('.multi.open')) {
    if (box === except) continue;
    box.classList.remove('open');
    box.querySelector('.multi-btn').setAttribute('aria-expanded', 'false');
  }
}

/** Rellena una categoría: el botón (ordenador) y una casilla por opción. `options` = [[valor, texto]]. */
function buildMulti(box, options) {
  const key = box.dataset.key;
  const menuId = `${box.id}-menu`;
  for (const [v, text] of options) labels[key][v] = text;
  const btn = el('button', { class: 'multi-btn', type: 'button', 'aria-expanded': 'false', 'aria-controls': menuId, title: box.dataset.title },
    el('span', { class: 'multi-label', text: box.dataset.all }));
  btn.addEventListener('click', () => {
    const open = !box.classList.contains('open');
    closeMenus(box);
    box.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    if (open) box.querySelector('input')?.focus();
  });
  const menu = el('fieldset', { class: 'multi-menu', id: menuId },
    el('legend', { text: box.dataset.title }),
    ...options.map(([v, text]) => el('label', { class: 'multi-option' },
      el('input', { type: 'checkbox', value: v, onchange: (e) => {
        const on = toggleValue(col[key], v, e.target.checked);
        col[key] = options.map(([x]) => x).filter((x) => on.includes(x)); // en el orden de la lista: «Furia, Calma»
        syncControls();
        renderCollection();
      } }),
      el('span', { text }))));
  box.replaceChildren(btn, menu);
}

const COL_PAGE = 120;
let colLimit = COL_PAGE;
// Cartas que se acaban de quitar del todo con "−": siguen en la cuadrícula (en gris) aunque esté
// "Solo las que tengo", para que no desaparezcan bajo el dedo. Se olvidan al cambiar el filtro.
const justEmptied = new Set();

/** "−" en la cuadrícula: quita una copia (la normal antes que la foil) y deja deshacerlo. */
function removeFromGrid(c, e) {
  const foil = !e?.n && e?.f > 0;
  store.add(c.id, -1, foil, 'colección');
  if (!store.owned(c.id)) justEmptied.add(c.id);
  renderCollection(true);
  toast(store.owned(c.id) ? `Quitada una copia de ${c.name}` : `Quitada: ${c.name}`, 5000, {
    label: 'Deshacer',
    onclick: () => {
      const entry = store.history.find((h) => h.id === c.id && h.foil === foil && !h.undone);
      if (entry) store.undoRemoval(entry, 1); // solo la copia de este "−"
      else store.add(c.id, 1, foil);
      renderCollection(true);
    },
  });
}

/** Desde «Progreso por set»: la colección con todas las cartas de ese set. */
export function showSetInCollection(id) {
  $('#picker-dialog').close();
  setFilters({ ...col, set: [id], owned: false });
  $('#col-grid').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function renderCollection(keepLimit = false) {
  if (!keepLimit) { colLimit = COL_PAGE; justEmptied.clear(); }
  const q = col.q.trim().toLowerCase();
  const has = (c) => store.owned(c.id) > 0 || justEmptied.has(c.id);
  let list = cards.filter((c) => cardMatches(c, col, { has, banned: banInfo }) &&
    (!q || `${c.name} ${c.tags.join(' ')} ${c.text} ${cardCode(c)}`.toLowerCase().includes(q)));
  // Cada orden, de menor a mayor; `dir` lo invierte. Lo que no tiene coste o precio va siempre al final.
  const dir = col.desc ? -1 : 1;
  const missingLast = (x, y) => (x == null) - (y == null) || (x == null ? 0 : dir * (x - y));
  const sorters = {
    set: (a, b) => dir * (cardIndex.get(a.id) - cardIndex.get(b.id)),
    name: (a, b) => dir * a.name.localeCompare(b.name),
    qty: (a, b) => dir * (store.owned(a.id) - store.owned(b.id)),
    energy: (a, b) => missingLast(a.energy, b.energy) || a.name.localeCompare(b.name),
    price: (a, b) => missingLast(unitPrice(a.id), unitPrice(b.id)),
    value: (a, b) => dir * (entryValue(a.id, store.collection[a.id]) - entryValue(b.id, store.collection[b.id])) || missingLast(unitPrice(a.id), unitPrice(b.id)),
  };
  list = [...list].sort(sorters[col.sort]);

  colCount = list.length;
  renderFilterBar();
  const copies = list.reduce((a, c) => a + store.owned(c.id), 0);
  const value = list.reduce((a, c) => a + entryValue(c.id, store.collection[c.id]), 0);
  $('#col-summary').textContent = (col.owned
    ? `${list.length} cartas distintas · ${copies} copias`
    : `${list.length} cartas · tienes ${list.filter((c) => store.owned(c.id)).length}`) + (value ? ` · valor ≈ ${eur(value)}` : '');

  const grid = $('#col-grid');
  grid.replaceChildren(...list.slice(0, colLimit).map((c) => {
    const e = store.collection[c.id];
    const n = e ? e.n + e.f : 0;
    return el('div', { class: `tile ${n ? '' : 'dim'}` },
      el('button', { class: 'tile-img', onclick: () => openCard(c) }, cardImg(c), n > 0 && el('span', { class: 'badge', text: `×${n}` }), foilBadge(e?.f), c.errata && el('span', { class: 'badge errata', title: 'Tiene errata', text: 'Errata' }), banBadge(c)),
      el('div', { class: 'tile-info' },
        el('span', { class: 'tile-name', title: c.name, text: c.name }),
        el('span', { class: 'tile-code muted small', text: cardCode(c) }),
        el('span', { class: `tile-price small ${unitPrice(c.id) >= VALUABLE_EUR ? 'price-hot' : 'muted'}`, text: unitPrice(c.id) != null ? eur(unitPrice(c.id)) : ' ' }),
        el('div', { class: 'tile-qty' },
          el('button', { class: 'icon-btn small', title: 'Quitar una', onclick: () => removeFromGrid(c, e), disabled: !n }, '−'),
          el('span', { class: 'qty', text: n }),
          el('button', { class: 'icon-btn small', title: 'Añadir una', onclick: () => { store.add(c.id, 1); renderCollection(true); } }, '+'),
        ),
      ),
    );
  }));
  if (list.length > colLimit) {
    grid.append(el('button', { class: 'btn ghost more', onclick: () => { colLimit += COL_PAGE; renderCollection(true); } }, `Mostrar más (${list.length - colLimit})`));
  }
  if (!list.length) {
    grid.append(el('p', { class: 'muted', text: col.owned && !store.totalOwned() ? 'Tu colección está vacía. Ve a Escanear para empezar.' : 'No hay cartas con estos filtros.' }));
  }
}

export function initCollection(ctx) {
  ({ cards, openCard } = ctx);
  cardIndex = new Map(cards.map((c, i) => [c.id, i]));
  const { sets } = ctx;
  buildMulti($('#col-set'), sets.map(([id, name]) => [id, `${name} (${id})`]));
  // En el orden de TYPE_ES ("Campeón" justo después de "Unidad"); los tipos desconocidos, al final.
  const present = new Set([...cards.map((c) => c.type), 'Champion']);
  const types = [...Object.keys(TYPE_ES).filter((t) => present.has(t)), ...[...present].filter((t) => !(t in TYPE_ES))];
  buildMulti($('#col-type'), types.map((t) => [t, TYPE_ES[t] || t]));
  buildMulti($('#col-domain'), Object.entries(DOMAIN_ES));
  const rarities = new Set(cards.map((c) => c.rarity));
  buildMulti($('#col-rarity'), [...Object.keys(RARITY_ES).filter((r) => rarities.has(r)), ...[...rarities].filter((r) => !(r in RARITY_ES))]
    .map((r) => [r, RARITY_ES[r] || r]));
  $('#col-search').addEventListener('input', (e) => { col.q = e.target.value; renderCollection(); });
  $('#col-sort').addEventListener('change', (e) => {
    col.sort = e.target.value;
    col.desc = SORT_DESC_FIRST.has(col.sort);
    syncSortDir();
    renderCollection();
  });
  $('#col-sort-dir').addEventListener('click', () => { col.desc = !col.desc; syncSortDir(); renderCollection(); });
  syncSortDir();
  for (const [key, sel] of Object.entries(TOGGLES)) $(sel).addEventListener('change', (e) => { col[key] = e.target.checked; renderCollection(); });
  // Los desplegables se cierran al pulsar fuera, con Escape (el foco vuelve a su botón) o al salir con el tabulador.
  document.addEventListener('click', (e) => { if (!e.target.closest('.multi')) closeMenus(); });
  $('#col-filter-panel').addEventListener('keydown', (e) => {
    const box = e.target.closest('.multi.open');
    if (e.key !== 'Escape' || !box) return;
    e.preventDefault();
    e.stopPropagation();
    closeMenus();
    box.querySelector('.multi-btn').focus();
  });
  $('#col-filter-panel').addEventListener('focusout', (e) => {
    const box = e.target.closest('.multi.open');
    if (box && e.relatedTarget && !box.contains(e.relatedTarget)) closeMenus();
  });

  $('#col-filters-btn').addEventListener('click', openFilters);
  // Al cerrar, los controles vuelven a su sitio (en el ordenador se ven en la página).
  $('#filters-dialog').addEventListener('close', () => $('#view-collection .filters').append($('#col-filter-panel')));
  // Si la ventana se ensancha con la hoja abierta, se cierra: ya caben en la página.
  matchMedia('(min-width: 640px)').addEventListener('change', (e) => { if (e.matches && $('#filters-dialog').open) $('#filters-dialog').close(); });

  $('#btn-export-excel').addEventListener('click', async (e) => {
    if (!store.totalOwned()) return toast('Tu colección está vacía.');
    e.target.disabled = true;
    try {
      await exportExcel(cards, store.collection);
    } catch (err) {
      toast(err.message);
    } finally {
      e.target.disabled = false;
    }
  });
  $('#btn-export-csv').addEventListener('click', () => {
    if (!store.totalOwned()) return toast('Tu colección está vacía.');
    exportCsv(cards, store.collection);
  });
  $('#btn-export-json').addEventListener('click', () => {
    download(`riftbound-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(store.exportData(), null, 1), 'application/json');
  });
  $('#import-json').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // para poder elegir otra vez el mismo archivo
    if (file) await importBackup(file);
  });
}
