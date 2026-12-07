// Modo torneo: un evento con varias rondas seguidas, sin tener que repetir los datos en cada una.
//
// store.settings.tournament = { name, deck, bestOf (1 | 3), timer (min, 0 = sin), started } (solo en
// este dispositivo). No se guarda nada más: las rondas son las partidas de ese evento desde el día en
// que empezó (eventKey, como en las estadísticas), así que apuntarlas a mano o con la Mesa cuenta igual
// y borrar una la quita. Se olvida solo pasadas TOURNAMENT_TTL sin rondas nuevas.
//
// Lo usan: la Mesa (openSetup lo rellena con evento, mazo, formato y temporizador), «Apuntar partida»
// (evento y mazo) y el aviso al guardar («Ronda 2 guardada · vas 2–0»).

import { store } from './store.js';
import { $, el, toast, confirmSheet } from './ui.js';
import { deckById, eventNames, eventKey, record, recordText, countText, legendThumb, legendChamp, segmented } from './matches.js';

let ctx; // { byId }
const TOURNAMENT_TTL = 18 * 3600000;
const TIMERS = [[0, 'No'], [30, '30 min'], [50, '50 min'], [60, '60 min']];
const RES_SHORT = { win: 'V', loss: 'D', draw: 'E' };

const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Las partidas del torneo, de la primera ronda a la última. */
export function rounds(tour = activeTournament()) {
  if (!tour) return [];
  const key = eventKey({ event: tour.name });
  const from = dayStart(tour.started);
  return store.matches.filter((m) => m.at >= from && eventKey(m) === key).sort((a, b) => a.at - b.at);
}

/** El torneo en marcha, o null (si lleva TOURNAMENT_TTL sin rondas nuevas, se olvida). */
export function activeTournament() {
  const tour = store.settings.tournament;
  if (!tour?.name) return null;
  const key = eventKey({ event: tour.name });
  const last = Math.max(tour.started, ...store.matches.filter((m) => eventKey(m) === key).map((m) => Math.max(m.at, m.updated ?? 0)));
  if (Date.now() - last > TOURNAMENT_TTL) {
    store.settings.tournament = null;
    store.saveSettings();
    return null;
  }
  return tour;
}

/** Lo que dice el aviso al guardar una partida del torneo: «Ronda 2 guardada · vas 2–0», o null. */
export function roundText(m) {
  const tour = activeTournament();
  if (!tour || eventKey(m) !== eventKey({ event: tour.name })) return null;
  const list = rounds(tour);
  const n = list.findIndex((x) => x.id === m.id) + 1;
  if (!n) return null;
  return `Ronda ${n} guardada · vas ${byMatch(list)}`;
}

/** Récord por partidas (en un torneo lo que cuenta son las rondas): «2–1» o «2–1–1». */
function byMatch(list) {
  const c = { win: 0, loss: 0, draw: 0 };
  for (const m of list) if (c[m.result] != null) c[m.result]++;
  return `${c.win}–${c.loss}${c.draw ? `–${c.draw}` : ''}`;
}

// ---------- Empezar ----------

/**
 * La hoja para empezar un torneo (se llega desde «Iniciar partida»). from: lo que ya se había puesto
 * allí ({ event, deck }); after: qué hacer al empezarlo (volver a «Iniciar partida», ya como ronda 1).
 */
export function openTournamentSetup(from = {}, after = null) {
  const dlg = $('#match-dialog');
  const lastDeck = store.matches.find((m) => m.deck && deckById(m.deck))?.deck ?? store.decks[0]?.id ?? null;
  const s = { name: from.event ?? '', deck: from.deck ?? lastDeck, bestOf: 3, timer: 50 };
  const events = [...eventNames().values()];
  const draw = () => {
    dlg.replaceChildren(
      el('div', { class: 'dialog-head' },
        el('h2', { text: 'Torneo' }),
        el('button', { class: 'icon-btn', type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
      el('form', {
        class: 'match-form',
        onsubmit: (e) => {
          e.preventDefault();
          const name = s.name.trim().replace(/\s+/g, ' ');
          if (!name) return toast('Ponle nombre al evento.');
          store.settings.tournament = { name, deck: s.deck, bestOf: s.bestOf, timer: s.timer, started: Date.now() };
          store.saveSettings();
          dlg.close();
          renderTournament();
          const n = rounds().length;
          toast(n ? `Torneo empezado: ya cuenta ${n} ronda${n === 1 ? '' : 's'} de hoy` : 'Torneo empezado');
          after?.();
        },
      },
        el('p', { class: 'muted small', text: 'Cada ronda se apunta con el evento, tu mazo, el formato y el temporizador ya puestos: solo falta el rival.' }),
        el('label', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Evento' }),
          el('input', {
            name: 'tour-name', value: s.name, maxlength: 80, list: 'tour-events', required: true, placeholder: 'Tienda X, Regional de…',
            oninput: (e) => { s.name = e.target.value; },
          }),
          el('datalist', { id: 'tour-events' }, ...events.map((ev) => el('option', { value: ev })))),
        el('label', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Tu mazo' }),
          el('select', { onchange: (e) => { s.deck = e.target.value || null; } },
            el('option', { value: '', text: 'Sin mazo', selected: !s.deck }),
            ...store.decks.map((d) => el('option', { value: d.id, text: d.name, selected: d.id === s.deck })))),
        el('div', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Formato' }),
          segmented('Formato', [[1, 'Un juego'], [3, 'Al mejor de 3']], s.bestOf, (v) => { s.bestOf = v; draw(); })),
        el('div', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Temporizador de ronda' }),
          segmented('Temporizador de ronda', TIMERS, s.timer, (v) => { s.timer = v; draw(); })),
        el('div', { class: 'actions match-actions' },
          el('button', { class: 'btn primary', type: 'submit' }, after ? 'Empezar y jugar' : 'Empezar torneo'))),
    );
  };
  draw();
  dlg.showModal();
  dlg.querySelector('[name="tour-name"]')?.focus();
}

// ---------- Panel en Partidas ----------

export function renderTournament() {
  const box = $('#match-tournament');
  if (!box || !ctx) return; // aún sin arrancar (matches.js y table.js pintan antes que initTournament)
  const tour = activeTournament();
  if (!tour) return box.replaceChildren();
  const list = rounds(tour);
  const deck = deckById(tour.deck);
  const meta = [deck?.name, tour.bestOf > 1 ? 'Al mejor de 3' : 'Un juego', tour.timer ? `${tour.timer} min` : null].filter(Boolean).join(' · ');
  box.replaceChildren(el('section', { class: 'tour-panel', 'aria-label': `Torneo ${tour.name}` },
    el('div', { class: 'tour-head' },
      el('div', { class: 'tour-title' },
        el('span', { class: 'ov-label', text: 'Torneo' }),
        el('strong', { text: tour.name }),
        el('span', { class: 'ov-sub', text: meta }),
        el('button', { class: 'link small tour-end', type: 'button', onclick: () => openSummary(tour) }, 'Terminar torneo')),
      el('div', { class: 'tour-record' },
        el('span', { class: 'ov-label', text: list.length ? `${list.length} ronda${list.length === 1 ? '' : 's'}` : 'Aún sin rondas' }),
        el('strong', { text: list.length ? byMatch(list) : '—' }))),
    list.length > 0 && el('ol', { class: 'tour-rounds' }, ...list.map(roundChip)),
    el('div', { class: 'actions tour-actions' },
      el('button', { class: 'btn small ghost', type: 'button', title: 'Apuntar una ronda a mano', onclick: () => $('#btn-new-match').click() }, 'Apuntar'),
      el('button', { class: 'btn small primary', type: 'button', onclick: () => $('#btn-table').click() },
        store.table ? 'Volver a la mesa' : `Jugar la ronda ${list.length + 1}`)),
  ));
}

/** Una ronda en el panel: su número, la Leyenda rival y el resultado. */
function roundChip(m, i) {
  const opp = ctx.byId.get(m.opp);
  return el('li', { class: `tour-round ${m.result ?? ''}`, title: `Ronda ${i + 1}: ${opp ? legendChamp(opp) : 'rival sin Leyenda'}${m.oppName ? ` (${m.oppName})` : ''}` },
    el('span', { class: 'tour-round-n', text: `R${i + 1}` }),
    legendThumb(m.opp),
    el('span', { class: `match-result ${m.result}`, text: `${RES_SHORT[m.result] ?? '?'}${m.score ? ` ${m.score.replace('-', '–')}` : ''}` }));
}

// ---------- Terminar ----------

/** Una línea por ronda: «R1 · Victoria 2–1 vs Jinx (Pepe) (8–5, 3–8, 8–6)». */
const roundLines = (list) => list.map((m, i) => {
  const opp = ctx.byId.get(m.opp);
  const who = [opp ? legendChamp(opp) : 'Leyenda sin apuntar', m.oppName && `(${m.oppName})`].filter(Boolean).join(' ');
  const pts = (m.points ?? []).filter(([a, b]) => a != null && b != null).map(([a, b]) => `${a}–${b}`).join(', ');
  return `R${i + 1} · ${{ win: 'Victoria', loss: 'Derrota', draw: 'Empate' }[m.result] ?? '—'}${m.score ? ` ${m.score.replace('-', '–')}` : ''} vs ${who}${pts ? ` (${pts})` : ''}`;
});

/** El resumen para copiar y pegar (en un chat, en las notas…). */
function summaryText(tour, list) {
  const deck = deckById(tour.deck);
  const date = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' }).format(tour.started);
  return [
    `${tour.name} · ${date}`,
    deck && `Mazo: ${deck.name}`,
    `Rondas: ${byMatch(list)} · Juegos: ${recordText(record(list))}`,
    '',
    ...roundLines(list),
  ].filter((x) => x != null && x !== false).join('\n');
}

async function openSummary(tour) {
  const list = rounds(tour);
  if (!list.length) {
    if (await confirmSheet('Terminar torneo', 'Aún no hay ninguna ronda apuntada. Se deja de rellenar el evento en las partidas nuevas.', 'Terminar')) endTournament();
    return;
  }
  const dlg = $('#match-dialog');
  const text = summaryText(tour, list);
  const games = record(list);
  dlg.replaceChildren(
    el('div', { class: 'dialog-head' },
      el('h2', { text: tour.name }),
      el('button', { class: 'icon-btn', type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
    el('div', { class: 'match-form' },
      el('div', { class: 'ov-strip' },
        el('div', { class: 'ov-cell' }, el('span', { class: 'ov-label', text: 'Rondas' }), el('strong', { text: byMatch(list) }), el('span', { class: 'ov-sub', text: `${list.length} jugadas` })),
        el('div', { class: 'ov-cell' }, el('span', { class: 'ov-label', text: 'Juegos' }), el('strong', { text: recordText(games) }), el('span', { class: 'ov-sub', text: countText(games) }))),
      el('pre', { class: 'tour-summary', text: roundLines(list).join('\n') }),
      el('div', { class: 'actions ask-actions' },
        el('button', {
          class: 'btn ghost', type: 'button',
          onclick: async () => {
            try { await navigator.clipboard.writeText(text); toast('Resumen copiado'); } catch { toast('No se ha podido copiar.'); }
          },
        }, 'Copiar resumen'),
        el('button', { class: 'btn primary', type: 'button', onclick: () => { dlg.close(); endTournament(); } }, 'Terminar'))),
  );
  if (!dlg.open) dlg.showModal();
}

function endTournament() {
  store.settings.tournament = null;
  store.saveSettings();
  renderTournament();
  toast('Torneo terminado. Sus partidas siguen en el historial, con el filtro por evento.');
}

export function initTournament(context) {
  ctx = context;
  renderTournament();
}
