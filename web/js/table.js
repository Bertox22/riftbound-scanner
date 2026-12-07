// Herramienta de mesa: un marcador a pantalla completa para jugar con el móvil en medio.
//
// "Iniciar partida" pide tu mazo (o tu Leyenda), el rival (una cuenta, si la hay, o solo un nombre)
// y su Leyenda, y si es a un juego o al mejor de 3. En la mesa cada jugador tiene su mitad (la del
// rival va girada para quien está enfrente): tocar arriba suma un punto y abajo lo resta. Llegar a
// los puntos de victoria solo avisa: los juegos y la partida se cierran a mano. Al terminar, la
// partida se guarda en tu historial (y, si el rival es un amigo, le llega como partida espejo).
//
// Mesa (store.table, solo en este dispositivo, así una recarga no la pierde):
// { id, started, bestOf (1 | 3), target (puntos para ganar un juego), me: { deck, legend },
//   opp: { name, legend, account: { id, username } | null, deck: { id, name } | null (su mazo, si es
//   un amigo) }, games: [[tuyos, rival], …] (el último es
//   el que se juega), fields: [[tuyo, del rival], …] (el Campo de batalla de cada uno en cada juego),
//   first: 'me' | 'opp' | null (quién empezó el primer juego), start: igual, pero del juego que se
//   juega, starts: ['me' | 'opp' | null, …] (quién empezó cada juego), chooser: 'me' | 'opp' | null (tiene que elegir quién empieza: en el primer juego, quien
//   gana el sorteo; en los siguientes, quien perdió el anterior) }
// Al mejor de 3, con 2–0 se puede jugar el tercero igualmente («Jugar el 3.º»): acaba 3–0 o 2–1.
// Además: timer (temporizador de ronda: { total, endsAt (en marcha) | left (en pausa), rang (ya
// avisó) }, o null) y undo (fotos de la mesa en JSON antes de cada acción, las últimas UNDO_MAX;
// deshacer no toca el temporizador). El centro de la barra abre el menú: temporizador y reiniciar.

import { store } from './store.js';
import { $, el, toast, cardImg, ask, confirmSheet } from './ui.js';
import { cloud, searchProfiles } from './cloud.js';
import {
  allLegends, legendTitle, legendChamp, canonicalLegend, deckById, blankMatch, deriveFromPoints, saveMatch, editMatch,
  battlefieldChooser, battlefieldName, canonicalBattlefield, deckBattlefields, rivalDeckField,
  rivalDeckLegend, rivalDeckBattlefields, loadRivalDecks, eventNames,
} from './matches.js';
import { activeTournament, rounds, roundText, renderTournament, openTournamentSetup } from './tournament.js';

let ctx; // { byId, showView }
let wakeLock = null;
let drawing = false; // el sorteo está en marcha

// El color del primer dominio de cada Leyenda tiñe su mitad (identidad, no datos).
const DOMAIN_COLOR = { Fury: '#e5484d', Calm: '#3fc07a', Mind: '#4c8dff', Body: '#f08c3a', Chaos: '#a066e8', Order: '#e2b955' };
const TARGETS = [8, 11];
// Sin temporizador por defecto (partidas tranquilas); para torneos se elige al iniciar y se recuerda.
const TIMERS = [[0, 'No'], [30, '30 min'], [50, '50 min'], [60, '60 min']];
const UNDO_MAX = 30;
let clockTimer = null; // el intervalo que mueve el reloj mientras la mesa está abierta

const t = () => store.table;
const current = () => t().games[t().games.length - 1];
const oppLabel = (tb = t()) => tb.opp.name || 'Rival';
/** Quién empieza el juego que se está jugando (las mesas de antes solo apuntaban el primero). */
const starter = () => t().start ?? (t().games.length === 1 ? t().first : null);
/** Quién empezó el juego i (las mesas de antes solo apuntaban el primero y el que se juega). */
const startOfGame = (tb, i) => tb.starts?.[i] ?? (i === 0 ? tb.first : i === tb.games.length - 1 ? tb.start : null) ?? null;
/** Los Campos del juego que se está jugando: [tuyo, del rival]. */
const fieldsNow = () => {
  const tb = t();
  tb.fields ??= [];
  return (tb.fields[tb.games.length - 1] ??= [null, null]);
};

// ---------- Iniciar partida ----------

/** Cuadrícula para elegir una Leyenda, con buscador (como en "Apuntar partida"). */
function legendChooser(selected, onpick) {
  let q = '';
  const grid = el('div', { class: 'legend-grid' });
  const draw = () => {
    const s = q.trim().toLowerCase();
    const list = allLegends().filter((c) => !s || legendTitle(c).toLowerCase().includes(s));
    grid.replaceChildren(...list.map((c) => el('button', {
      type: 'button', class: `legend-opt${c.id === selected ? ' selected' : ''}`, onclick: () => onpick(c.id),
    }, cardImg(c), el('span', { text: legendChamp(c) }))));
    if (!list.length) grid.append(el('p', { class: 'muted small', text: 'Ninguna Leyenda con ese nombre.' }));
  };
  draw();
  return el('div', { class: 'legend-choose' },
    el('div', { class: 'legend-search' }, el('input', { type: 'search', placeholder: 'Buscar Leyenda…', 'aria-label': 'Buscar Leyenda', oninput: (e) => { q = e.target.value; draw(); } })),
    grid);
}

function legendButton(id, label, onclick) {
  const card = ctx.byId.get(id);
  return el('button', { type: 'button', class: `legend-pick${card ? '' : ' empty-pick'}`, onclick },
    card ? cardImg(card, 'thumb small') : null,
    el('span', { class: 'grow' }, card ? legendTitle(card) : label),
    el('span', { class: 'muted small', text: card ? 'Cambiar' : '' }));
}

/** La Leyenda que viene del mazo del rival: se ve, pero no se cambia. */
function lockedLegend(id) {
  const card = ctx.byId.get(id);
  return el('div', { class: 'legend-pick locked' }, cardImg(card, 'thumb small'),
    el('span', { class: 'grow' }, legendTitle(card)),
    el('span', { class: 'muted small', text: 'La de su mazo' }));
}

function segmented(name, options, value, onpick) {
  return el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': name },
    ...options.map(([v, label]) => el('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), onclick: () => onpick(v) }, label)));
}

/** Hoja para preparar la partida antes de pasar a la mesa. */
export function openSetup() {
  if (t()) return openTable(); // ya hay una en marcha
  const dlg = $('#match-dialog');
  const lastDeck = store.matches.find((m) => m.deck && deckById(m.deck))?.deck ?? store.decks[0]?.id ?? null;
  // En un torneo, el evento de la ronda anterior (si la última partida es de hace menos de 12 h).
  const recent = store.matches[0];
  const lastEvent = recent && Date.now() - recent.at < 12 * 3600000 ? recent.event ?? '' : '';
  const s = { deck: lastDeck, legend: null, oppName: '', account: null, oppDeck: null, oppLegend: null, event: lastEvent, bestOf: 1, target: 8, timer: store.settings.tableTimer ?? 0 };
  // En un torneo, cada ronda empieza con su evento, tu mazo, el formato y el temporizador: solo falta el rival.
  const tour = activeTournament();
  if (tour) Object.assign(s, { event: tour.name, bestOf: tour.bestOf, timer: tour.timer }, deckById(tour.deck) ? { deck: tour.deck } : {});
  const title = tour ? `Ronda ${rounds(tour).length + 1}` : 'Iniciar partida';
  const events = [...eventNames().values()];
  let choosing = null; // 'me' | 'opp': mostrando la cuadrícula de Leyendas
  let found = []; // cuentas que coinciden con el nombre del rival
  let searchTimer = null;

  const myLegend = () => canonicalLegend(deckById(s.deck)?.legend) ?? s.legend;

  // Sugerencias para el rival: primero tus amigos, luego otras cuentas con ese nombre.
  const suggestions = () => {
    const q = s.oppName.trim().toLowerCase();
    if (q.length < 2 || s.account) return [];
    const friends = (cloud.people ?? []).filter((p) => p.friend && (p.username.toLowerCase().includes(q) || p.display_name?.toLowerCase().includes(q)));
    const ids = new Set(friends.map((p) => p.id));
    return [...friends.map((p) => ({ ...p, friend: true })), ...found.filter((p) => !ids.has(p.id)).map((p) => ({ ...p, friend: !!cloud.people?.find((x) => x.id === p.id)?.friend }))].slice(0, 6);
  };

  const draw = () => {
    const focusedName = document.activeElement?.name;
    const pos = document.activeElement?.selectionStart;
    const sugg = suggestions();
    const friend = s.account && cloud.people?.find((p) => p.id === s.account.id)?.friend;
    // Con el mazo de tu amigo, su Leyenda es la de ese mazo (no se elige).
    const deckLegend = friend ? rivalDeckLegend(s.account.id, s.oppDeck, s.oppLegend) : null;
    if (deckLegend) { s.oppLegend = deckLegend; if (choosing === 'opp') choosing = null; }
    dlg.replaceChildren(
      el('div', { class: 'dialog-head' },
        el('h2', { text: title }),
        el('button', { class: 'icon-btn', type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
      el('form', {
        class: 'match-form',
        onsubmit: (e) => {
          e.preventDefault();
          if (!myLegend()) return toast('Elige tu mazo o tu Leyenda.');
          dlg.close();
          start(s, myLegend());
        },
      },
        // Un torneo: el evento, el mazo, el formato y el temporizador se quedan puestos para todas las rondas.
        !tour && el('button', {
          type: 'button', class: 'link small tour-link',
          onclick: () => openTournamentSetup({ event: s.event, deck: s.deck }, () => openSetup()),
        }, '¿Es un torneo? Deja puestos el evento, el mazo y el formato para todas las rondas'),
        el('label', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Tu mazo' }),
          el('select', { onchange: (e) => { s.deck = e.target.value || null; draw(); } },
            el('option', { value: '', text: 'Sin mazo', selected: !s.deck }),
            ...store.decks.map((d) => el('option', { value: d.id, text: d.name, selected: d.id === s.deck })))),
        !deckById(s.deck)?.legend && el('div', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Tu Leyenda' }),
          choosing === 'me'
            ? legendChooser(s.legend, (id) => { s.legend = id; choosing = null; draw(); })
            : legendButton(s.legend, 'Elegir tu Leyenda', () => { choosing = 'me'; draw(); })),
        el('label', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Rival' }),
          el('input', {
            name: 'opp-name', value: s.oppName, maxlength: 40, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
            placeholder: 'Su usuario, o su nombre si no tiene cuenta',
            oninput: (e) => {
              s.oppName = e.target.value;
              s.account = null;
              s.oppDeck = null;
              clearTimeout(searchTimer);
              if (cloud.username && s.oppName.trim().length >= 2) {
                searchTimer = setTimeout(async () => {
                  try { found = await searchProfiles(s.oppName); } catch { found = []; }
                  draw();
                }, 300);
              }
              draw();
            },
          })),
        sugg.length > 0 && el('ul', { class: 'person-list opp-suggest' }, ...sugg.map((p) => el('li', {},
          el('button', {
            type: 'button', class: 'person-open', onclick: () => { s.account = { id: p.id, username: p.username }; s.oppName = p.username; s.oppDeck = null; found = []; draw(); },
          },
          el('span', { class: 'person-avatar', 'aria-hidden': 'true', text: (p.display_name || p.username)[0].toUpperCase() }),
          el('span', { class: 'grow' },
            el('strong', { text: p.display_name || p.username }),
            el('span', { class: 'muted small', text: `@${p.username}${p.friend ? ' · amigo' : ''}` })))))),
        s.account && el('p', { class: 'muted small', text: friend
          ? `Es tu amigo: al terminar le llegará la partida para que la guarde en su historial.`
          : `@${s.account.username} no es tu amigo (no os seguís los dos): la partida se guarda solo con su nombre.` }),
        // Con qué mazo juega tu amigo: al elegirlo, su Leyenda pasa a ser la del rival.
        friend && rivalDeckField(s.account.id, s.account.username, s.oppDeck, (d) => {
          s.oppDeck = d ? { id: d.id, name: d.name } : null;
          if (d?.legend && ctx.byId.has(canonicalLegend(d.legend))) s.oppLegend = canonicalLegend(d.legend);
          draw();
        }, draw),
        el('div', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Leyenda del rival' }),
          deckLegend && ctx.byId.has(deckLegend)
            ? lockedLegend(deckLegend)
            : choosing === 'opp'
              ? legendChooser(s.oppLegend, (id) => { s.oppLegend = id; choosing = null; draw(); })
              : legendButton(s.oppLegend, 'Elegir su Leyenda', () => { choosing = 'opp'; draw(); })),
        el('label', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Evento (opcional)' }),
          el('input', {
            name: 'event', value: s.event, maxlength: 80, list: 'mesa-events', placeholder: 'Casual, Tienda X, Regional…',
            oninput: (e) => { s.event = e.target.value; },
          }),
          el('datalist', { id: 'mesa-events' }, ...events.map((ev) => el('option', { value: ev })))),
        el('div', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Formato' }),
          segmented('Formato', [[1, 'Un juego'], [3, 'Al mejor de 3']], s.bestOf, (v) => { s.bestOf = v; draw(); })),
        el('div', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Puntos para ganar un juego' }),
          segmented('Puntos para ganar', TARGETS.map((n) => [n, String(n)]), s.target, (v) => { s.target = v; draw(); })),
        el('div', { class: 'match-field' },
          el('span', { class: 'match-label', text: 'Temporizador de ronda' }),
          segmented('Temporizador de ronda', TIMERS, s.timer, (v) => { s.timer = v; draw(); })),
        el('div', { class: 'actions match-actions' },
          el('button', { class: 'btn primary', type: 'submit' }, 'Empezar'))),
    );
    if (focusedName) {
      const again = dlg.querySelector(`[name="${focusedName}"]`);
      again?.focus();
      if (pos != null) again?.setSelectionRange?.(pos, pos);
    }
  };
  draw();
  dlg.showModal();
}

function start(s, myLegend) {
  store.saveTable({
    id: crypto.randomUUID?.() ?? String(Date.now()), started: Date.now(), bestOf: s.bestOf, target: s.target,
    me: { deck: s.deck, legend: myLegend },
    opp: { name: s.oppName.trim(), legend: s.oppLegend, account: s.account, deck: s.account ? s.oppDeck : null },
    event: s.event.trim().replace(/\s+/g, ' '),
    games: [[0, 0]], fields: [[null, null]], starts: [null], first: null, start: null, chooser: null,
    timer: s.timer ? { total: s.timer * 60000, endsAt: Date.now() + s.timer * 60000, left: null, rang: false } : null, undo: [],
  });
  // La próxima vez, el mismo temporizador.
  store.settings.tableTimer = s.timer;
  store.saveSettings();
  openTable();
}

// ---------- Mesa ----------

/** ¿Hay alguien que ya gana el juego que se está jugando? 0 tú, 1 el rival, null nadie. */
function leader() {
  const [a, b] = current();
  const target = t().target;
  if (a >= target && a > b) return 0;
  if (b >= target && b > a) return 1;
  return null;
}

/**
 * La mitad de un jugador, de arriba abajo tal como la mira él: su nombre y su Leyenda con los juegos
 * ganados, los puntos (tocarlos suma uno), la pista hasta los puntos de victoria y los botones − y +,
 * que quedan en su borde de la mesa. La del rival se gira entera.
 */
function half(side) {
  const tb = t();
  const p = side === 0 ? tb.me : tb.opp;
  const legend = ctx.byId.get(p.legend);
  const score = current()[side];
  const won = leader() === side;
  const tint = DOMAIN_COLOR[(legend?.domain ?? []).find((d) => DOMAIN_COLOR[d])] ?? '#555';
  const name = side === 0 ? (cloud.profile?.display_name || cloud.username || 'Tú') : oppLabel(tb);
  const startsHere = starter() === (side === 0 ? 'me' : 'opp');
  const field = fieldsNow()[side];
  const chooses = tb.chooser === (side === 0 ? 'me' : 'opp');
  const bump = (d) => {
    const to = Math.max(0, Math.min(99, current()[side] + d));
    if (to === current()[side]) return;
    remember();
    const before = leader();
    current()[side] = to;
    store.saveTable();
    navigator.vibrate?.(10);
    // Solo cambia esta mitad (y la barra), salvo que cambie quién gana el juego, que se ve en las dos.
    if (leader() === before) refreshHalf(side); else renderTable();
  };
  const filled = Math.min(score, tb.target);
  return el('section', {
    class: `mesa-half${side === 1 ? ' flipped' : ''}${won ? ' won' : ''}`,
    style: `--tint: ${tint}`, 'aria-label': `${name}: ${score} puntos`,
  },
    legend && store.settings.tableArt !== false && el('div', { class: 'mesa-art', style: `background-image: url("${legend.image}")`, 'aria-hidden': 'true' }),
    el('header', { class: 'mesa-head' },
      el('div', { class: 'mesa-who' },
        el('strong', { text: name }),
        legend && el('span', { text: legendChamp(legend) })),
      tb.bestOf > 1 && el('div', { class: 'mesa-games', 'aria-label': `${gamesWon(side)} juego${gamesWon(side) === 1 ? '' : 's'} ganado${gamesWon(side) === 1 ? '' : 's'}` },
        el('span', { text: 'Juegos' }),
        // Dos casillas; tres si se juega el tercero con 2–0 y lo gana el mismo (3–0).
        ...Array.from({ length: Math.max(2, gamesWon(side)) }, (_, i) => el('i', { class: i < gamesWon(side) ? 'on' : '' })))),
    el('button', {
      class: `mesa-bf${field ? '' : ' empty'}`, type: 'button',
      'aria-label': field ? `Campo de batalla de ${name}: ${battlefieldName(field)}. Cambiar` : `Elegir el Campo de batalla de ${name}`,
      onclick: () => pickField(side, name),
    }, field ? battlefieldName(field) : '+ Campo de batalla'),
    el('button', {
      class: 'mesa-score', type: 'button', 'aria-label': `Sumar un punto a ${name}`, onclick: () => bump(1),
    },
      // Un 6 o un 9 girados se confunden: van subrayados, como en los dados.
      el('span', { class: `mesa-num${/[69]/.test(String(score)) ? ' marked' : ''}`, text: String(score) }),
      el('span', { class: 'mesa-track', 'aria-hidden': 'true' },
        ...Array.from({ length: tb.target }, (_, i) => el('i', { class: i < filled ? 'on' : '' }))),
      won ? el('span', { class: 'mesa-flag', text: 'Gana el juego' })
        : startsHere ? el('span', { class: 'mesa-flag start', text: 'Empieza' })
          : el('span', { class: 'mesa-flag none', 'aria-hidden': 'true' })),
    el('div', { class: 'mesa-steps' },
      el('button', { class: 'mesa-step', type: 'button', 'aria-label': `Quitar un punto a ${name}`, disabled: !score, onclick: () => bump(-1) }, '−'),
      el('button', { class: 'mesa-step plus', type: 'button', 'aria-label': `Sumar un punto a ${name}`, onclick: () => bump(1) }, '+')),
    chooses && choosePanel(side));
}

/**
 * Quien elige quién empieza: en el primer juego, el que gana el sorteo; en los siguientes, el que
 * perdió el anterior. Va en su mitad, así que lo lee de frente.
 */
function choosePanel(side) {
  const self = side === 0 ? 'me' : 'opp';
  const other = side === 0 ? 'opp' : 'me';
  const otherName = other === 'opp' ? oppLabel() : (cloud.profile?.display_name || cloud.username || 'tu rival');
  return el('div', { class: 'mesa-choose', role: 'group', 'aria-label': 'Elegir quién empieza' },
    el('strong', { text: t().games.length === 1 ? 'Has ganado el sorteo' : 'Perdiste el juego anterior' }),
    el('span', { text: '¿Quién empieza?' }),
    el('button', { class: 'mesa-choice', type: 'button', onclick: () => chooseFirst(self) }, 'Empiezo yo'),
    el('button', { class: 'mesa-choice', type: 'button', onclick: () => chooseFirst(other) }, `Empieza ${otherName}`));
}

/** Juegos ya cerrados que ha ganado un lado (el que se está jugando no cuenta). */
function gamesWon(side) {
  return t().games.slice(0, -1).filter(([a, b]) => (side === 0 ? a > b : b > a)).length;
}

function iconBtn(label, svg, onclick) {
  const b = el('button', { class: 'mesa-btn', type: 'button', title: label, 'aria-label': label, onclick });
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg>`;
  return b;
}

/** ¿La partida ya tiene ganador, contando el juego que se está jugando si alguien ya lo gana? */
function decided() {
  if (t().bestOf === 1) return leader() !== null;
  return gamesWon(0) + (leader() === 0) >= 2 || gamesWon(1) + (leader() === 1) >= 2;
}

/**
 * La barra del medio, para quien tiene el móvil delante. Solo una acción va en blanco: «Terminar
 * juego» cuando alguien ya gana el juego y quedan juegos (lo guarda y pasa al siguiente), «Terminar»
 * cuando la partida ya está decidida (la guarda en el historial).
 */
function bar() {
  const tb = t();
  const n = tb.games.length;
  const [a, b] = current();
  const over = leader() !== null;
  const done = decided();
  const closeGame = tb.bestOf > 1 && over && !done;
  // 2–0 en el segundo juego: se puede jugar el tercero igualmente (acaba 3–0 o 2–1).
  const canThird = tb.bestOf > 1 && n === 2 && over && done;
  // Cerrar un juego sin llegar a los puntos (p. ej. si alguien se rinde).
  const canNext = tb.bestOf > 1 && n < 3 && !over && !(gamesWon(0) >= 2 || gamesWon(1) >= 2) && (a > 0 || b > 0);
  // Sorteo en el primer juego; en los siguientes elige quien perdió (si el anterior acabó empatado, sorteo).
  const prev = tb.games[n - 2];
  const canDraw = !a && !b && !tb.chooser && (n === 1 || (prev[0] === prev[1] && !starter()));
  const pill = (text, label, onclick, primary) => el('button', { class: `mesa-pill${primary ? ' primary' : ''}`, type: 'button', 'aria-label': label, onclick }, text);
  return el('div', { class: 'mesa-bar' },
    iconBtn('Salir de la mesa (la partida sigue guardada)', '<path d="M15 6l-6 6 6 6"/>', closeTable),
    canDraw && pill('Sortear', 'Sortear quién elige quién empieza', drawFirst, false),
    // El centro abre el menú de la mesa (temporizador y reiniciar). Con temporizador, el reloj va arriba.
    el('button', { class: 'mesa-status', type: 'button', 'aria-label': 'Temporizador y opciones de la partida', onclick: openMenu },
      tb.timer
        ? el('strong', { class: 'mesa-clock' })
        : el('strong', { text: tb.bestOf > 1 ? `Juego ${n}` : 'Un juego' }),
      el('span', { text: tb.bestOf > 1
        ? `${tb.timer ? `Juego ${n} · ` : ''}${gamesWon(0)}–${gamesWon(1)} · a ${tb.target}`
        : `a ${tb.target} puntos` })),
    undoBtn(),
    canNext && pill('Siguiente', 'Cerrar este juego y empezar el siguiente', nextGame, false),
    canThird && pill('Jugar el 3.º', 'Guardar el juego 2 y jugar el tercero aunque la partida ya esté decidida', nextGame, false),
    closeGame
      ? pill('Terminar juego', `Guardar el juego ${n} y empezar el juego ${n + 1}`, nextGame, true)
      : pill('Terminar', 'Terminar y guardar la partida', finish, done));
}

function renderTable() {
  const root = $('#mesa');
  if (!t()) { root.hidden = true; return; }
  root.replaceChildren(half(1), bar(), half(0));
  tickClock();
}

/** Repinta solo una mitad y la barra: la otra, con su ilustración, se queda como está (gasta menos). */
function refreshHalf(side) {
  const root = $('#mesa');
  const halves = root.querySelectorAll(':scope > .mesa-half'); // [rival, tú]
  const barNode = root.querySelector(':scope > .mesa-bar');
  if (halves.length !== 2 || !barNode || drawing) return renderTable();
  halves[side === 0 ? 1 : 0].replaceWith(half(side));
  barNode.replaceWith(bar());
  tickClock();
}

// ---------- Deshacer ----------

/** Guarda cómo está la mesa antes de una acción, para poder deshacerla (sin el temporizador). */
function remember() {
  const { undo = [], timer, ...rest } = t();
  t().undo = [...undo.slice(-(UNDO_MAX - 1)), JSON.stringify(rest)];
}

function undoBtn() {
  const b = iconBtn('Deshacer lo último', '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', undo);
  b.disabled = !t().undo?.length;
  return b;
}

function undo() {
  const tb = t();
  const last = tb.undo?.pop();
  if (!last) return;
  store.saveTable({ ...JSON.parse(last), timer: tb.timer, undo: tb.undo });
  navigator.vibrate?.(10);
  renderTable();
}

// ---------- Temporizador ----------

const clockLeft = (tm) => (tm.endsAt != null ? tm.endsAt - Date.now() : tm.left);
/** 49:05; pasado el tiempo, +1:23. */
function clockText(ms) {
  const s = Math.ceil(Math.abs(ms) / 1000);
  return `${ms <= -1000 ? '+' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Pone el reloj de la barra al día y, la primera vez que llega a 0, avisa. */
function tickClock() {
  const tm = t()?.timer;
  if (!tm) return;
  const ms = clockLeft(tm);
  const node = $('#mesa .mesa-clock');
  if (node) {
    node.textContent = clockText(ms);
    node.classList.toggle('paused', tm.endsAt == null);
    node.classList.toggle('low', ms > 0 && ms <= 5 * 60000);
    node.classList.toggle('over', ms <= 0);
  }
  if (ms <= 0 && !tm.rang) {
    tm.rang = true;
    store.saveTable();
    navigator.vibrate?.([300, 150, 300, 150, 300]);
    toast('Se ha acabado el tiempo de la ronda', 6000);
  }
}

function setTimer(tm) {
  t().timer = tm;
  store.saveTable();
  renderTable();
  runClock();
}

/** El reloj solo se mueve si hay temporizador y la mesa está a la vista: una vez por segundo. */
function runClock() {
  clearInterval(clockTimer);
  clockTimer = null;
  if (t()?.timer && !$('#mesa').hidden) clockTimer = setInterval(tickClock, 1000);
}

/** ¿Se ha acabado el tiempo de la ronda? */
const timeUp = () => !!t()?.timer && clockLeft(t().timer) <= 0;
const pauseTimer = (tm) => setTimer({ ...tm, left: clockLeft(tm), endsAt: null });
const resumeTimer = (tm) => setTimer({ ...tm, endsAt: Date.now() + tm.left, left: null });
/** Sumar o quitar minutos (para cuadrar con el reloj del juez). Si vuelve a quedar tiempo, volverá a avisar. */
function shiftTimer(tm, ms) {
  const left = clockLeft(tm) + ms;
  setTimer({ ...tm, ...(tm.endsAt != null ? { endsAt: Date.now() + left } : { left }), rang: left <= 0 ? tm.rang : false });
}
const newTimer = (min) => setTimer({ total: min * 60000, endsAt: Date.now() + min * 60000, left: null, rang: false });

/** Menú del centro de la barra: el temporizador (pausa, ajustar, quitar o poner) y reiniciar. */
function openMenu() {
  const dlg = $('#match-dialog');
  const btn = (text, onclick, cls = '') => el('button', { class: `btn small ${cls}`, type: 'button', onclick: () => { onclick(); draw(); } }, text);
  const draw = () => {
    if (!t()) return dlg.close();
    const tm = t().timer;
    dlg.replaceChildren(
      el('div', { class: 'dialog-head' },
        el('h2', { text: 'Partida' }),
        el('button', { class: 'icon-btn', type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
      el('div', { class: 'match-form' },
      el('div', { class: 'match-field' },
        el('span', { class: 'match-label', text: 'Temporizador de ronda' }),
        tm
          ? el('div', { class: 'mesa-menu-timer' },
            el('strong', { class: 'mesa-menu-clock', text: clockText(clockLeft(tm)) }),
            el('span', { class: 'muted small', text: `${tm.endsAt == null ? 'En pausa' : 'En marcha'} · ronda de ${Math.round(tm.total / 60000)} min` }),
            el('div', { class: 'actions' },
              btn('−1 min', () => shiftTimer(tm, -60000)),
              btn('+1 min', () => shiftTimer(tm, 60000)),
              btn(tm.endsAt == null ? 'Seguir' : 'Pausar', () => (tm.endsAt == null ? resumeTimer : pauseTimer)(tm), 'primary')),
            el('div', { class: 'actions' },
              btn('Volver a empezar', () => newTimer(Math.round(tm.total / 60000)), 'ghost'),
              btn('Desactivar', () => setTimer(null), 'ghost')))
          : el('div', { class: 'actions' },
            ...TIMERS.filter(([m]) => m).map(([m, label]) => btn(label, () => newTimer(m))))),
      // Rendirse cierra el juego aunque vaya 0–0: quien gana se apunta los puntos de victoria.
      leader() === null && el('div', { class: 'match-field' },
        el('span', { class: 'match-label', text: t().bestOf > 1 ? `Rendición (juego ${t().games.length})` : 'Rendición' }),
        el('div', { class: 'actions' },
          el('button', { class: 'btn small ghost', type: 'button', onclick: async () => { if (await concede('me')) dlg.close(); } }, 'Me rindo'),
          el('button', { class: 'btn small ghost', type: 'button', onclick: async () => { if (await concede('opp')) dlg.close(); } }, `${oppLabel()} se rinde`))),
      // Sin las ilustraciones de fondo la mesa gasta menos (y se recuerda para la próxima).
      el('div', { class: 'match-field' },
        el('span', { class: 'match-label', text: 'Pantalla' }),
        el('div', { class: 'actions' },
          btn(store.settings.tableArt === false ? 'Poner ilustraciones' : 'Quitar ilustraciones (gasta menos)', () => {
            store.settings.tableArt = store.settings.tableArt === false;
            store.saveSettings();
            renderTable();
          }, 'ghost'))),
      el('div', { class: 'match-field' },
        el('span', { class: 'match-label', text: 'Marcador' }),
        el('div', { class: 'actions' },
          el('button', { class: 'btn small danger', type: 'button', onclick: async () => { if (await reset()) dlg.close(); } }, 'Reiniciar la partida')))),
    );
  };
  draw();
  // El reloj del menú también corre.
  const live = setInterval(() => {
    if (!dlg.open) return clearInterval(live);
    const tm = t()?.timer;
    const node = dlg.querySelector('.mesa-menu-clock');
    if (tm && node) node.textContent = clockText(clockLeft(tm));
  }, 1000);
  if (!dlg.open) dlg.showModal();
}

export function openTable() {
  if (!t()) return;
  $('#mesa').hidden = false;
  document.body.classList.add('mesa-open');
  if (location.hash !== '#mesa') history.pushState({ mesa: true }, '', '#mesa');
  renderTable();
  keepAwake();
  runClock();
}

function closeTable() {
  $('#mesa').hidden = true;
  document.body.classList.remove('mesa-open');
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  clearInterval(clockTimer);
  // Cerrada con el botón: se deshace el paso de la mesa (o, si se abrió al cargar la página, se cambia
  // por Partidas). Cerrada con «atrás», el historial ya está en su sitio.
  if (location.hash === '#mesa') {
    if (history.state?.mesa) history.back();
    else history.replaceState({ tab: true }, '', '#partidas');
  }
  ctx.showView('matches', true);
  refreshButton();
}

/** Que la pantalla no se apague mientras se juega (donde el navegador lo permite). */
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* no disponible */ }
}

// ---------- Acciones ----------

/** Sorteo: las dos mitades se iluminan por turnos y se para en una, que elige quién empieza. */
function drawFirst() {
  if (drawing) return;
  drawing = true;
  const halves = [...document.querySelectorAll('.mesa-half')]; // [rival, tú]
  const pick = Math.random() < 0.5 ? 'me' : 'opp';
  const steps = 9 + (pick === 'me' ? 1 : 0); // acaba en la mitad elegida
  let i = 0;
  const tick = () => {
    halves.forEach((h, k) => h.classList.toggle('lit', k === i % 2));
    if (++i < steps) setTimeout(tick, 70 + i * 18);
    else {
      drawing = false;
      halves.forEach((h) => h.classList.remove('lit'));
      if (!t()) return;
      remember();
      if (t().games.length === 1) t().first = null;
      t().start = null;
      (t().starts ??= [])[t().games.length - 1] = null;
      t().chooser = pick;
      store.saveTable();
      renderTable();
      flash(pick === 'me' ? 0 : 1);
    }
  };
  tick();
}

/** Apunta a quien haya elegido el ganador del sorteo como el que empieza. */
function chooseFirst(who) {
  remember();
  if (t().games.length === 1) t().first = who;
  t().start = who;
  (t().starts ??= [])[t().games.length - 1] = who;
  t().chooser = null;
  store.saveTable();
  renderTable();
  toast(who === 'me' ? 'Empiezas tú' : `Empieza ${oppLabel()}`);
  flash(who === 'me' ? 0 : 1);
}

function flash(side) {
  document.querySelectorAll('.mesa-half')[side === 0 ? 1 : 0]?.classList.add('picked');
}

async function nextGame() {
  const [a, b] = current();
  if (!a && !b) return toast('Este juego aún no tiene puntos.');
  const n = t().games.length;
  const third = decided(); // 2–0: el tercero se juega aunque la partida ya esté decidida
  if (!await confirmSheet(third ? 'Jugar el tercer juego' : `Terminar el juego ${n}`, third
    ? `El juego ${n} (${a}–${b}) se guarda y la partida acabará 3–0 o 2–1.`
    : `El juego ${n} (${a}–${b}) se guarda y empieza el juego ${n + 1}.`, third ? 'Jugar el 3.º' : 'Terminar juego')) return;
  remember();
  const tb = t();
  fieldsNow(); // que el juego cerrado tenga su sitio en los Campos
  tb.starts = tb.games.map((_, i) => startOfGame(tb, i)); // y en quién empezó (las mesas de antes)
  tb.games.push([0, 0]);
  tb.fields.push([null, null]);
  tb.starts.push(null);
  // El que perdió el juego elige quién empieza el siguiente (si quedó empatado, se sortea).
  tb.start = null;
  tb.chooser = a < b ? 'me' : b < a ? 'opp' : null;
  store.saveTable();
  renderTable();
  toast(`Juego ${n} guardado (${gamesWon(0)}–${gamesWon(1)}). Empieza el juego ${n + 1}.`);
  if (tb.chooser) flash(tb.chooser === 'me' ? 0 : 1);
}

/**
 * Alguien se rinde en el juego que se está jugando: el otro lo gana con los puntos de victoria (o uno
 * más que quien se rinde) y quien se rinde se queda con los suyos. Se puede deshacer.
 */
async function concede(who) {
  const g = current();
  const w = who === 'me' ? 1 : 0; // el que gana
  const name = who === 'me' ? 'Te rindes' : `${oppLabel()} se rinde`;
  const pts = Math.max(g[w], t().target, g[1 - w] + 1);
  const shown = w === 0 ? `${pts}–${g[1]}` : `${g[0]}–${pts}`;
  if (!await confirmSheet(name, `El juego ${t().games.length} quedará ${shown} y se podrá deshacer.`, who === 'me' ? 'Me rindo' : 'Se rinde')) return false;
  remember();
  g[w] = pts;
  store.saveTable();
  renderTable();
  toast(`${name}. Juego ${t().games.length}: ${shown}.`);
  return true;
}

/** Vuelve los puntos a 0 (se puede deshacer). Devuelve si se hizo. */
async function reset() {
  if (!await confirmSheet('Reiniciar la partida', 'Los puntos vuelven a 0 (se puede deshacer).', 'Reiniciar', 'danger')) return false;
  remember();
  const tb = t();
  tb.games = [[0, 0]];
  tb.fields = [tb.fields?.[0] ?? [null, null]]; // los Campos del primer juego siguen valiendo
  tb.first = null;
  tb.start = null;
  tb.starts = [null];
  tb.chooser = null;
  store.saveTable();
  renderTable();
  return true;
}

/** Elegir el Campo de batalla de un jugador en el juego que se está jugando. */
function pickField(side, name) {
  const tb = t();
  const dlg = $('#match-dialog');
  const n = tb.games.length;
  const used = (tb.fields ?? []).slice(0, n - 1).map((f) => f?.[side]).filter(Boolean);
  dlg.replaceChildren(
    el('div', { class: 'dialog-head' },
      el('h2', { text: side === 0 ? 'Tu Campo de batalla' : `Campo de batalla de ${name}` }),
      el('button', { class: 'icon-btn', type: 'button', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
    tb.bestOf > 1 && el('p', { class: 'muted small', text: `Juego ${n}` }),
    battlefieldChooser(fieldsNow()[side], (id) => {
      remember();
      fieldsNow()[side] = canonicalBattlefield(id);
      store.saveTable();
      dlg.close();
      renderTable();
    }, {
      used,
      // Primero los del mazo de cada uno: el tuyo y, si es un amigo y se sabe su mazo, el suyo.
      ...(side === 0
        ? { suggested: deckBattlefields(tb.me.deck) }
        : { suggested: rivalDeckBattlefields(tb.opp.account?.id, tb.opp.deck), from: `Del mazo de ${name}` }),
    }),
  );
  if (!dlg.open) dlg.showModal();
  // Los mazos de tu amigo aún no han llegado (p. ej. tras recargar): al llegar, se vuelve a pintar.
  if (side === 1 && tb.opp.deck && tb.opp.account && !rivalDeckBattlefields(tb.opp.account.id, tb.opp.deck).length) {
    const shown = dlg.firstChild;
    loadRivalDecks(tb.opp.account.id).then(() => {
      if (dlg.open && dlg.firstChild === shown && rivalDeckBattlefields(tb.opp.account.id, tb.opp.deck).length) pickField(side, name);
    }, () => {});
  }
}

/** La partida de la mesa, lista para el historial. */
function toMatch(tb) {
  // Los juegos con puntos, cada uno con sus Campos.
  const side = { me: true, opp: false };
  const kept = tb.games.map((g, i) => [g, tb.fields?.[i] ?? [null, null], side[startOfGame(tb, i)] ?? null]).filter(([[a, b]]) => a || b);
  const games = kept.map(([g]) => g);
  const fields = kept.map(([, f]) => f);
  const friend = tb.opp.account && cloud.people?.find((p) => p.id === tb.opp.account.id)?.friend;
  const m = {
    ...blankMatch(), at: tb.started, deck: tb.me.deck, my: tb.me.legend, opp: tb.opp.legend,
    oppName: tb.opp.name, rival: friend ? tb.opp.account.id : null,
    oppDeck: friend ? tb.opp.deck ?? null : null,
    points: games, starts: kept.map(([, , s]) => s), first: side[startOfGame(tb, 0)] ?? null,
    battlefields: fields.some(([x, y]) => x || y) ? fields : [],
    event: tb.event ?? '',
  };
  deriveFromPoints(m);
  if (!m.result) { // un marcador que no es de "al mejor de 3" (p. ej. con un juego empatado)
    const w = games.filter(([a, b]) => a > b).length, l = games.filter(([a, b]) => b > a).length;
    m.result = w > l ? 'win' : l > w ? 'loss' : 'draw';
    m.score = null;
  }
  return m;
}

async function finish() {
  const tb = t();
  if (!tb.games.some(([a, b]) => a || b)) {
    if (await confirmSheet('Cerrar la mesa', 'No hay puntos: no se guardará nada.', 'Cerrar sin guardar', 'danger')) { store.saveTable(null); closeTable(); }
    return;
  }
  // Se acabó el tiempo con un juego a medias: según las reglas de torneo, tras los 3 turnos extra lo gana
  // quien vaya 2 puntos o más por delante; si no, es empate. Una sola hoja, que ya dice cómo queda (dos
  // hojas seguidas se cruzan con el paso «atrás» de back.js).
  const summary = (m) => `${{ win: 'victoria', loss: 'derrota', draw: 'empate' }[m.result]} (${m.points.map(([x, y]) => `${x}–${y}`).join(', ')})`;
  const withNote = (m, note) => { m.notes = m.notes ? `${m.notes}\n${note}` : note; return m; };
  const [a, b] = current();
  const n = tb.games.length;
  let m;
  if (timeUp() && leader() === null && (a || b) && Math.abs(a - b) < 2) {
    const drawn = structuredClone(tb);
    const top = Math.max(a, b);
    drawn.games[n - 1] = [top, top];
    const asDraw = withNote(toMatch(drawn), `J${n}: ${a}–${b} al acabar el tiempo (empate según las reglas de torneo).`);
    const asIs = toMatch(tb);
    const how = await ask('Se ha acabado el tiempo', [
      `Juego ${n}: ${a}–${b}. Tras los 3 turnos extra, si nadie va 2 puntos o más por delante, el juego es empate (reglas de torneo).`,
      `Con empate la partida queda en ${summary(asDraw)}, y el ${a}–${b} en las notas. Tal cual: ${summary(asIs)}.`,
    ], [{ label: 'Cancelar', value: null }, { label: 'Tal cual', value: 'raw' }, { label: 'Empate y terminar', value: 'draw', kind: 'primary' }]);
    if (!how) return;
    m = how === 'draw' ? asDraw : asIs;
  } else {
    m = toMatch(tb);
    if (timeUp() && leader() === null && (a || b)) withNote(m, `J${n}: ${a}–${b} al acabar el tiempo (gana quien va 2 o más por delante).`);
    const early = tb.bestOf > 1 && !decided() && !m.notes ? 'Nadie ha ganado aún 2 juegos. ' : '';
    if (!await confirmSheet('Terminar la partida', `${early}Se guardará como ${summary(m)}.`, 'Terminar')) return;
  }
  saveMatch(m);
  store.saveTable(null);
  closeTable();
  const saved = store.matches.find((x) => x.id === m.id);
  const said = roundText(m) ?? 'Partida guardada';
  toast(m.rival ? `${said}. Le llegará a ${tb.opp.name}.` : said, 5000, { label: 'Editar', onclick: () => saved && editMatch(saved) });
}

// ---------- Arranque ----------

/** El botón de Partidas dice "Volver a la mesa" mientras hay una partida en marcha. */
function refreshButton() {
  const b = $('#btn-table');
  b.textContent = t() ? 'Volver a la mesa' : 'Iniciar partida';
  renderTournament();
}

export function initTable(context) {
  ctx = context;
  $('#btn-table').addEventListener('click', openSetup);
  refreshButton();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#mesa').hidden) keepAwake(); });
  // Atrás en el móvil sale de la mesa (la partida sigue guardada).
  window.addEventListener('popstate', () => { if (location.hash !== '#mesa' && !$('#mesa').hidden) closeTable(); });
  if (location.hash === '#mesa' && t()) openTable();
}
