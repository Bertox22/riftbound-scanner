// Abrir una caja o unos sobres: una compra del Balance y lo que sale de ella, escaneado seguido.
//
// «Abrir caja o sobres» (en Escanear) elige una compra de producto ya apuntada o apunta una nueva, y
// empieza una lista de escaneadas limpia. Mientras dura, la franja de encima de la lista dice cuánto
// llevas sacado frente a lo que costó. Al terminar se ve el resumen y queda en la compra:
// m.opened = { at, cards, foil, value, top: [{ card, foil, qty, value }] } (las MAX_TOP que más valen;
// value = precio de Cardmarket de ese día). En la nube va en ledger.details (cloud.js), sin SQL nuevo.
// La caja que se abre está en store.scan.opening = { ledger (id de la compra), label, price, started }.

import { store, newUuid } from './store.js';
import { $, el, toast, cardImg, cardCode, confirmSheet } from './ui.js';
import { unitPrice, eur } from './prices.js';
import { session, sessionTotals, clearSession, watchSession, renderRecent } from './scan.js';
import { parsePrice, dateToAt, dateValue, saveEntry, segmented, field } from './ledger.js';

export const MAX_TOP = 30; // las que se guardan en la compra (ledger.details admite 30)
const RECENT_DAYS = 60; // compras de producto que se ofrecen para abrir

const opening = () => store.scan?.opening ?? null;
const money = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${eur(Math.abs(v))}`;

/** Las compras de producto de los últimos días que aún no se han abierto, la más reciente primero. */
const unopened = () => store.ledger.filter((m) => m.kind === 'buy' && !m.card && !m.opened && Date.now() - m.at < RECENT_DAYS * 86400000);
const costOf = (m) => Math.round(m.qty * m.price * 100) / 100;

/** Cada copia de la lista con su precio de hoy, de la que más vale a la que menos. */
function pulls(rows = session) {
  const out = [];
  for (const e of rows) {
    for (const foil of [false, true]) {
      const qty = foil ? e.f : e.n;
      if (qty) out.push({ card: e.card, foil, qty, value: unitPrice(e.card.id, foil) ?? 0 });
    }
  }
  return out.sort((a, b) => b.value - a.value || b.qty - a.qty);
}

// ---------- Franja en Escanear ----------

function renderOpening() {
  const box = $('#opening');
  const o = opening();
  if (!o) {
    box.replaceChildren(el('button', { class: 'btn ghost small opening-start', type: 'button', onclick: openStart }, 'Abrir caja o sobres'));
    return;
  }
  const { copies, value } = sessionTotals();
  const diff = Math.round((value - o.price) * 100) / 100;
  box.replaceChildren(el('section', { class: 'opening-bar', 'aria-label': `Abriendo ${o.label}` },
    el('div', { class: 'grow' },
      el('span', { class: 'ov-label', text: 'Abriendo' }),
      el('strong', { class: 'opening-name', text: o.label }),
      el('span', { class: 'ov-sub', text: `${copies} carta${copies === 1 ? '' : 's'} · costó ${eur(o.price)}` })),
    el('div', { class: 'opening-value' },
      el('strong', { text: eur(value) }),
      el('span', { class: `small ${diff >= 0 ? 'ok' : 'muted'}`, text: copies ? money(diff) : 'aún nada' })),
    el('button', { class: 'btn primary small', type: 'button', onclick: openFinish }, 'Terminar')));
}

// ---------- Empezar ----------

function openStart() {
  const dlg = $('#picker-dialog');
  const pending = unopened();
  const f = { mode: pending.length ? 'old' : 'new', pick: pending[0]?.id ?? null };
  const labels = [...new Set(store.ledger.filter((m) => m.kind === 'buy' && !m.card).map((m) => m.label).filter(Boolean))];
  const labelInput = el('input', { placeholder: 'Caja Vendetta, 3 sobres de Origins…', maxlength: 120, list: 'opening-labels' });
  const priceInput = el('input', { inputmode: 'decimal', placeholder: '0,00' });
  const dateInput = el('input', { type: 'date', value: dateValue(new Date()), max: dateValue(new Date()) });
  const zone = el('div', { class: 'ledger-form' });
  const listNote = session.length
    ? el('p', { class: 'muted small', text: 'La lista de escaneadas empieza vacía (lo que tiene ahora sigue en tu colección).' })
    : null;

  const draw = () => zone.replaceChildren(...(f.mode === 'old'
    ? [el('ul', { class: 'history-list opening-picks' }, ...pending.map((m) => el('li', {},
      el('button', {
        type: 'button', class: `history-row opening-pick${m.id === f.pick ? ' selected' : ''}`, 'aria-pressed': String(m.id === f.pick),
        onclick: () => { f.pick = m.id; draw(); },
      },
      el('span', { class: 'grow' },
        el('strong', { text: m.qty > 1 ? `${m.qty}× ${m.label}` : m.label }),
        el('span', { class: 'muted small', text: new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' }).format(m.at) })),
      el('span', { class: 'ledger-amount buy', text: eur(costOf(m)) })))))]
    : [field('Producto', labelInput, el('datalist', { id: 'opening-labels' }, ...labels.map((l) => el('option', { value: l })))),
      el('div', { class: 'ledger-form-row' }, field('Precio (€)', priceInput), field('Fecha', dateInput)),
      el('p', { class: 'muted small', text: 'Se apunta como compra en el Balance.' })]));

  const start = () => {
    let buy;
    if (f.mode === 'old') {
      buy = store.ledger.find((m) => m.id === f.pick);
      if (!buy) return toast('Elige una compra.');
    } else {
      const label = labelInput.value.trim().replace(/\s+/g, ' ').slice(0, 120);
      const price = parsePrice(priceInput.value);
      if (!label) return toast('Pon qué vas a abrir.');
      if (price == null) return toast('Pon lo que costó (0 si fue un regalo).');
      buy = { id: newUuid(), at: dateToAt(dateInput.value), kind: 'buy', label, card: null, foil: false, qty: 1, price, ownedBefore: null, inCollection: false, updated: Date.now() };
      saveEntry(buy);
    }
    store.saveScan({ ...store.scan, opening: { ledger: buy.id, label: buy.label, price: costOf(buy), started: Date.now() } });
    clearSession(); // la lista empieza vacía (y repinta la franja)
    dlg.close();
    toast(`Abriendo ${buy.label}: escanea lo que salga`);
  };

  dlg.replaceChildren(
    el('div', { class: 'dialog-head' },
      el('h2', { text: 'Abrir caja o sobres' }),
      el('button', { class: 'icon-btn', type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
    el('div', { class: 'ledger-form' },
      el('p', { class: 'muted small', text: 'Escanea lo que salga y al terminar verás cuánto vale frente a lo que costó.' }),
      pending.length > 0 && segmented(() => [['old', 'Compra ya apuntada'], ['new', 'Compra nueva']], () => f.mode, (v) => { f.mode = v; draw(); }),
      zone,
      listNote,
      el('div', { class: 'actions ask-actions' }, el('button', { class: 'btn primary', type: 'button', onclick: start }, 'Empezar'))),
  );
  draw();
  dlg.showModal();
}

// ---------- Terminar ----------

async function openFinish() {
  const o = opening();
  if (!o) return;
  const buy = store.ledger.find((m) => m.id === o.ledger);
  const { copies, foil, value } = sessionTotals();
  if (!copies) {
    if (await confirmSheet('Terminar sin cartas', 'No has escaneado nada: la compra se queda en el Balance sin resultado.', 'Terminar')) stop();
    return;
  }
  const all = pulls();
  const diff = Math.round((value - o.price) * 100) / 100;
  const dlg = $('#picker-dialog');
  dlg.replaceChildren(
    el('div', { class: 'dialog-head' },
      el('h2', { text: o.label }),
      el('button', { class: 'icon-btn', type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
    el('div', { class: 'ledger-form' },
      el('div', { class: 'opening-result' },
        el('span', { class: 'ov-label', text: 'Has sacado' }),
        el('strong', { text: eur(value) }),
        el('span', { class: diff >= 0 ? 'ok' : 'muted', text: `de ${eur(o.price)} · ${money(diff)}` })),
      el('div', { class: 'ov-strip' },
        el('div', { class: 'ov-cell' }, el('span', { class: 'ov-label', text: 'Cartas' }), el('strong', { text: String(copies) })),
        el('div', { class: 'ov-cell' }, el('span', { class: 'ov-label', text: 'Foil' }), el('strong', { text: String(foil) }))),
      el('span', { class: 'ov-label', text: 'Las mejores' }),
      el('ol', { class: 'opening-top' }, ...all.slice(0, 3).map((p) => el('li', {},
        cardImg(p.card, 'thumb small'),
        el('span', { class: 'grow' },
          el('strong', { text: p.card.name }),
          el('span', { class: 'muted small', text: `${cardCode(p.card)}${p.foil ? ' · foil' : ''}${p.qty > 1 ? ` · ×${p.qty}` : ''}` })),
        el('span', { class: 'opening-price', text: eur(p.value) })))),
      !buy && el('p', { class: 'muted small', text: 'La compra ya no está en el Balance: el resultado no se guardará en ella.' }),
      el('div', { class: 'actions ask-actions' },
        el('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Seguir abriendo'),
        el('button', {
          class: 'btn primary', type: 'button',
          onclick: () => {
            if (buy) {
              buy.opened = { at: Date.now(), cards: copies, foil, value, top: all.slice(0, MAX_TOP).map((p) => ({ card: p.card.id, foil: p.foil, qty: p.qty, value: p.value })) };
              buy.updated = Date.now();
              store.saveLedger();
            }
            dlg.close();
            stop();
            toast(buy ? 'Guardado en el Balance' : 'Caja terminada');
          },
        }, 'Guardar y terminar'))),
  );
  if (!dlg.open) dlg.showModal();
}

/** Deja de abrir: la lista se queda como está, para repasarla (con «Vaciar» otra vez). */
function stop() {
  store.saveScan({ ...store.scan, opening: null });
  renderOpening();
  renderRecent();
}

export function initOpening() {
  watchSession(() => opening() && renderOpening());
  renderOpening();
}
