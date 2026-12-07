// Hoja "Tu cuenta": entrar con correo y contraseña, crear cuenta (usuario + correo que hay que
// confirmar), recuperar la contraseña, estado de la sincronización y la pregunta de qué hacer la
// primera vez que una cuenta con datos entra en un dispositivo con datos.

import { $, el, toast } from './ui.js';
import { friendsView } from './friends.js';
import { cloud, onCloudChange, initCloud, signIn, signUp, signOut, syncNow, resetPassword, updatePassword, loadProfile, saveProfile, USERNAME_RE, EMAIL_RE } from './cloud.js';

const dlg = () => $('#account-dialog');
let choice = null; // { questions, auto, picks, resolve } mientras se pregunta qué hacer con los datos
let error = '';
let busy = false;
let mode = 'in'; // in (entrar) · up (crear cuenta) · forgot (recuperar) · sent (correo enviado) · recovery (nueva contraseña)
let sentTo = '';
let draft = { id: '', username: '', email: '', password: '' }; // lo escrito, para no perderlo al repintar
let editing = null; // borrador del perfil mientras se edita
let panel = 'main'; // con sesión: main (perfil y sincronización) · friends (amigos)

const STATUS = {
  off: 'Sin sesión: los datos solo están en este dispositivo.',
  syncing: 'Sincronizando…',
  pending: 'Hay cambios por subir…',
  offline: 'Sin conexión: los cambios se subirán al volver.',
};

function statusText() {
  if (cloud.state === 'idle') {
    const t = cloud.lastSync?.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    return `Todo sincronizado${t ? ` (${t})` : ''}.`;
  }
  if (cloud.state === 'error') return `No se pudo sincronizar: ${cloud.error}`;
  return cloud.error && cloud.state === 'pending' ? cloud.error : STATUS[cloud.state];
}

function head(title) {
  return el('div', { class: 'dialog-head' },
    el('h2', { text: title }),
    el('button', { class: 'icon-btn', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg().close() }, '✕'));
}

/** Ejecuta una acción del formulario mostrando "Un momento…" y el error, si lo hay. */
async function run(action) {
  error = '';
  busy = true;
  render();
  try {
    await action();
  } catch (err) {
    error = err.message;
  } finally {
    busy = false;
    render();
  }
}

const field = (label, attrs) => el('label', {}, el('span', { text: label }), el('input', attrs));
const errorBox = () => error && el('p', { class: 'form-error', role: 'alert', text: error });
const link = (text, to) => el('button', { class: 'link small', type: 'button', disabled: busy, onclick: () => { mode = to; error = ''; render(); } }, text);

function form(onsubmit, ...children) {
  const f = el('form', { class: 'account-form', onsubmit: (e) => { e.preventDefault(); onsubmit(f); } }, ...children);
  return f;
}

function signInView() {
  return [
    el('p', { text: 'Con una cuenta, tu colección y tus mazos se guardan en la nube y aparecen en todos tus dispositivos.' }),
    form((f) => {
      draft.id = f.login.value.trim();
      draft.password = f.password.value;
      run(async () => {
        await signIn(draft.id, draft.password);
        draft.password = '';
        toast('Sesión iniciada');
      });
    },
    field('Correo', { name: 'login', value: draft.id, inputmode: 'email', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true, 'aria-describedby': 'account-hint' }),
    field('Contraseña', { name: 'password', value: draft.password, type: 'password', autocomplete: 'current-password', required: true }),
    el('p', { id: 'account-hint', class: 'muted small', text: 'Si tu cuenta es de antes de pedir correo, entra con tu usuario.' }),
    errorBox(),
    el('div', { class: 'actions' },
      el('button', { class: 'btn primary', type: 'submit', disabled: busy }, busy ? 'Un momento…' : 'Entrar'),
      el('button', { class: 'btn ghost', type: 'button', disabled: busy, onclick: () => { mode = 'up'; error = ''; render(); } }, 'Crear cuenta')),
    el('p', { class: 'account-links' }, link('¿Has olvidado la contraseña?', 'forgot'))),
  ];
}

function signUpView() {
  return [
    el('p', { text: 'Te enviaremos un correo para confirmar la cuenta. El usuario es el nombre que verán los demás.' }),
    form((f) => {
      draft.username = f.username.value.trim();
      draft.email = f.email.value.trim();
      draft.password = f.password.value;
      if (!USERNAME_RE.test(draft.username)) { error = 'El usuario debe tener de 3 a 20 letras, números o _ (sin espacios ni tildes).'; return render(); }
      if (!EMAIL_RE.test(draft.email)) { error = 'Ese correo no es válido.'; return render(); }
      if (draft.password.length < 6) { error = 'La contraseña debe tener al menos 6 caracteres.'; return render(); }
      run(async () => {
        const inside = await signUp(draft.username, draft.email, draft.password);
        draft.password = '';
        if (inside) toast(`Cuenta creada: ${draft.username}`);
        else { sentTo = draft.email; mode = 'sent'; }
      });
    },
    field('Usuario', { name: 'username', value: draft.username, autocomplete: 'nickname', autocapitalize: 'none', spellcheck: 'false', required: true, maxlength: 20, 'aria-describedby': 'signup-hint' }),
    field('Correo', { name: 'email', value: draft.email, type: 'email', autocomplete: 'email', required: true }),
    field('Contraseña', { name: 'password', value: draft.password, type: 'password', autocomplete: 'new-password', required: true, minlength: 6, 'aria-describedby': 'signup-hint' }),
    el('p', { id: 'signup-hint', class: 'muted small', text: 'Usuario de 3 a 20 letras, números o _. Contraseña de 6 caracteres o más.' }),
    errorBox(),
    el('div', { class: 'actions' },
      el('button', { class: 'btn primary', type: 'submit', disabled: busy }, busy ? 'Un momento…' : 'Crear cuenta')),
    el('p', { class: 'account-links' }, link('Ya tengo cuenta', 'in'))),
  ];
}

function forgotView() {
  return [
    el('p', { text: 'Escribe el correo de tu cuenta y te enviaremos un enlace para poner una contraseña nueva.' }),
    form((f) => {
      draft.email = f.email.value.trim();
      run(async () => {
        await resetPassword(draft.email);
        sentTo = draft.email;
        mode = 'sent';
      });
    },
    field('Correo', { name: 'email', value: draft.email || (draft.id.includes('@') ? draft.id : ''), type: 'email', autocomplete: 'email', required: true }),
    errorBox(),
    el('div', { class: 'actions' },
      el('button', { class: 'btn primary', type: 'submit', disabled: busy }, busy ? 'Un momento…' : 'Enviar enlace')),
    el('p', { class: 'account-links' }, link('Volver', 'in'))),
  ];
}

function sentView() {
  return [
    el('p', {}, 'Te hemos enviado un correo a ', el('strong', { text: sentTo }), '. Ábrelo y pulsa el enlace: volverás aquí con la sesión iniciada.'),
    el('p', { class: 'muted small', text: 'Si no lo ves en unos minutos, mira en la carpeta de spam.' }),
    el('div', { class: 'actions' }, el('button', { class: 'btn ghost', onclick: () => { mode = 'in'; render(); } }, 'Entendido')),
  ];
}

function recoveryView() {
  return [
    el('p', { text: 'Escribe tu contraseña nueva.' }),
    form((f) => {
      const password = f.password.value;
      run(async () => {
        await updatePassword(password);
        mode = 'in';
        toast('Contraseña cambiada');
      });
    },
    field('Contraseña nueva', { name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 6 }),
    errorBox(),
    el('div', { class: 'actions' },
      el('button', { class: 'btn primary', type: 'submit', disabled: busy }, busy ? 'Un momento…' : 'Guardar'))),
  ];
}

const SIGNED_OUT = { in: ['Tu cuenta', signInView], up: ['Crear cuenta', signUpView], forgot: ['Recuperar contraseña', forgotView], sent: ['Revisa tu correo', sentView] };

/** Perfil: nombre visible, ciudad, bio y si lo pueden ver otros. */
function profileView() {
  const p = cloud.profile;
  if (!p) return el('p', { class: 'muted small', text: 'Cargando tu perfil…' });
  if (!editing) {
    return el('div', { class: 'profile-box' },
      el('div', { class: 'profile-top' },
        el('div', { class: 'grow' },
          el('strong', { text: p.display_name || p.username }),
          el('div', { class: 'muted small', text: [`@${p.username}`, p.city].filter(Boolean).join(' · ') })),
        el('span', { class: `profile-badge${p.is_public ? ' on' : ''}`, text: p.is_public ? 'Público' : 'Privado' })),
      p.bio && el('p', { class: 'profile-bio', text: p.bio }),
      el('div', { class: 'actions' },
        el('button', { class: 'btn ghost small', type: 'button', onclick: () => { editing = { ...p }; error = ''; render(); } }, 'Editar perfil'),
        el('button', { class: 'btn ghost small', type: 'button', onclick: () => { dlg().close(); location.hash = `@${p.username}`; } }, 'Ver mi perfil')));
  }
  // Lo escrito se guarda en el borrador al momento: la hoja se repinta cuando cambia la sincronización.
  const read = (f) => ({ display_name: f.display_name.value, city: f.city.value, bio: f.bio.value, is_public: f.is_public.checked });
  const f = form((f) => {
    editing = read(f);
    run(async () => {
      await saveProfile(editing);
      editing = null;
      toast('Perfil guardado');
    });
  },
  field('Nombre visible', { name: 'display_name', value: editing.display_name ?? '', maxlength: 40, autocomplete: 'off', placeholder: cloud.profile.username }),
  field('Ciudad', { name: 'city', value: editing.city ?? '', maxlength: 60, autocomplete: 'address-level2', placeholder: 'Para quedar a jugar o cambiar cartas' }),
  el('label', {}, el('span', { text: 'Sobre ti' }), el('textarea', { name: 'bio', rows: 3, maxlength: 280, placeholder: 'Qué juegas, dónde sueles jugar…' }, editing.bio ?? '')),
  el('label', { class: 'toggle' },
    el('input', { type: 'checkbox', name: 'is_public', checked: !!editing.is_public }),
    el('span', { text: 'Perfil público' })),
  el('p', { class: 'muted small', text: 'Con el perfil público, cualquiera con tu enlace ve tu colección, tus mazos y tus estadísticas de partidas. Sin él, solo los mazos que compartas uno a uno.' }),
  errorBox(),
  el('div', { class: 'actions' },
    el('button', { class: 'btn primary small', type: 'submit', disabled: busy }, busy ? 'Un momento…' : 'Guardar'),
    el('button', { class: 'btn ghost small', type: 'button', disabled: busy, onclick: () => { editing = null; error = ''; render(); } }, 'Cancelar')));
  f.addEventListener('input', () => { editing = read(f); });
  return f;
}

function signedInView() {
  return [
    el('h3', { class: 'account-section first', text: 'Tu perfil' }),
    profileView(),
    el('h3', { class: 'account-section', text: 'Amigos' }),
    el('button', { class: 'export-option', type: 'button', onclick: () => { panel = 'friends'; render(); } },
      el('strong', { text: cloud.people?.length ? peopleSummary() : 'Buscar y seguir a otros jugadores' }),
      el('span', { class: 'muted small', text: 'Seguir, amigos y quién te sigue' })),
    el('h3', { class: 'account-section', text: 'Sincronización' }),
    el('p', { class: `sync-status ${cloud.state}`, role: 'status', text: statusText() }),
    el('p', { class: 'muted small', text: 'Tu colección y tus mazos se sincronizan solos en todos los dispositivos donde entres. Si sales, se quedan también en este.' }),
    el('div', { class: 'actions' },
      el('button', { class: 'btn ghost small', disabled: cloud.state === 'syncing', onclick: () => syncNow() }, 'Sincronizar ahora'),
      el('button', { class: 'btn danger small', onclick: async () => {
        // Lo que aún no ha subido se queda solo en este dispositivo: mejor saberlo antes de salir.
        const unsynced = cloud.state !== 'idle';
        if (!confirm(unsynced
          ? 'Hay cambios de este dispositivo que aún no se han subido a tu cuenta. Si sales ahora, se quedan solo aquí hasta que vuelvas a entrar. ¿Salir igualmente?'
          : '¿Salir de la cuenta? Tus datos se quedan también en este dispositivo.')) return;
        await signOut();
        toast('Sesión cerrada');
      } }, 'Salir')),
  ];
}

const KINDS = {
  cards: {
    title: 'Cartas', one: 'carta', many: 'cartas', first: 'max',
    options: {
      max: ['Juntar sin duplicar', 'De cada carta, la cantidad mayor de los dos lados. Lo normal si es la misma colección.'],
      sum: ['Sumar las copias', 'Solo si son cartas distintas: 2 aquí y 2 en la cuenta serían 4.'],
      cloud: ['Solo las de la cuenta', 'Este dispositivo se queda con las cartas de la cuenta.'],
      device: ['Solo las de este dispositivo', 'La cuenta se queda con las cartas de este dispositivo.'],
    },
  },
  decks: {
    title: 'Mazos', one: 'mazo', many: 'mazos', first: 'merge',
    options: {
      merge: ['Juntar', 'Conserva los mazos de los dos lados.'],
      cloud: ['Solo los de la cuenta', 'Este dispositivo se queda con los mazos de la cuenta.'],
      device: ['Solo los de este dispositivo', 'La cuenta se queda con los mazos de este dispositivo.'],
    },
  },
  matches: {
    title: 'Partidas', one: 'partida', many: 'partidas', first: 'merge',
    options: {
      merge: ['Juntar', 'Conserva las partidas de los dos lados.'],
      cloud: ['Solo las de la cuenta', 'Este dispositivo se queda con las partidas de la cuenta.'],
      device: ['Solo las de este dispositivo', 'La cuenta se queda con las partidas de este dispositivo.'],
    },
  },
};

const howMany = (n, kind) => `${n} ${n === 1 ? KINDS[kind].one : KINDS[kind].many}`;

/** ¿Se conservan partidas de un lado cuyos mazos no se conservan? Se quedan sin mazo. */
function orphanRisk() {
  const { decks, matches } = choice.picks;
  return !!decks && !!matches && decks !== 'merge' && matches !== decks;
}

function pick(kind, how) {
  choice.picks[kind] = how;
  // Sin repintar la hoja: no se pierde el foco ni la posición en la lista de opciones.
  dlg().querySelector('.merge-orphans').hidden = !orphanRisk();
}

function choiceGroup({ kind, local, remote, results }) {
  const { title, options } = KINDS[kind];
  return el('fieldset', { class: 'merge-group' },
    el('legend', { text: title }),
    el('p', { class: 'muted small', text: `Aquí: ${howMany(local, kind)}. En tu cuenta: ${howMany(remote, kind)}.` }),
    ...Object.entries(options).map(([how, [label, hint]]) => el('label', { class: 'merge-option' },
      el('input', {
        type: 'radio', name: `merge-${kind}`, value: how, checked: choice.picks[kind] === how,
        onchange: () => pick(kind, how),
      }),
      el('span', { class: 'grow' },
        el('strong', { text: label }),
        el('span', { class: 'muted small', text: hint })),
      el('span', { class: 'merge-result', text: howMany(results[how], kind), title: 'Lo que quedará' }))));
}

function choiceView() {
  const { questions, auto, foreign } = choice;
  const autoNames = auto.map((kind) => KINDS[kind].title.toLowerCase());
  return [
    el('p', { text: foreign
      ? 'Los datos de este dispositivo son de otra cuenta que entró aquí antes. Elige qué hacer con cada cosa: si no son tuyos, quédate con los de tu cuenta.'
      : 'Este dispositivo y tu cuenta tienen datos distintos. Elige qué hacer con cada cosa.' }),
    ...questions.map(choiceGroup),
    autoNames.length > 0 && el('p', { class: 'muted small', text: `No hay que elegir nada para ${autoNames.join(' ni ')}: ya coinciden o solo están en un lado.` }),
    el('p', { class: 'muted small merge-orphans', hidden: !orphanRisk(), text: 'Las partidas de un mazo que no se conserve se guardan igual, pero aparecerán como «Mazo borrado».' }),
    el('div', { class: 'actions' },
      el('button', { class: 'btn primary', type: 'button', onclick: answer }, 'Aplicar')),
  ];
}

function answer() {
  const { resolve, picks } = choice;
  choice = null;
  resolve(picks);
  render();
}

function peopleSummary() {
  const friends = cloud.people.filter((p) => p.friend).length;
  const followers = cloud.people.filter((p) => p.follower && !p.friend).length;
  return [friends && `${friends} amigo${friends === 1 ? '' : 's'}`, followers && `${followers} te sigue${followers === 1 ? '' : 'n'}`].filter(Boolean).join(' · ') || `Sigues a ${cloud.people.length}`;
}

function friendsHead() {
  return el('div', { class: 'dialog-head' },
    el('button', { class: 'btn ghost small', type: 'button', onclick: () => { panel = 'main'; render(); } }, '← Cuenta'),
    el('h2', { text: 'Amigos' }),
    el('button', { class: 'icon-btn', title: 'Cerrar', 'aria-label': 'Cerrar', onclick: () => dlg().close() }, '✕'));
}

function render() {
  const d = dlg();
  // La hoja se repinta entera (también al cambiar la sincronización): se conserva el campo en el que
  // se estaba escribiendo y la posición del cursor.
  const focused = d.contains(document.activeElement) ? document.activeElement : null;
  const keep = focused?.name && { name: focused.name, start: focused.selectionStart, end: focused.selectionEnd };
  draw(d);
  const again = keep && d.querySelector(`[name="${keep.name}"]`);
  if (again) {
    again.focus();
    try { again.setSelectionRange(keep.start, keep.end); } catch { /* casillas sin cursor */ }
  }
}

function draw(d) {
  if (choice) d.replaceChildren(head('Juntar datos'), ...choiceView().filter(Boolean));
  else if (mode === 'recovery') d.replaceChildren(head('Contraseña nueva'), ...recoveryView());
  else if (cloud.username && panel === 'friends') d.replaceChildren(friendsHead(), ...friendsView({ rerender: render, close: () => dlg().close() }));
  else if (cloud.username) d.replaceChildren(head('Tu cuenta'), ...signedInView().filter(Boolean));
  else {
    const [title, view] = SIGNED_OUT[mode] ?? SIGNED_OUT.in;
    d.replaceChildren(head(title), ...view());
  }
}

function open() {
  error = '';
  if (mode === 'sent' || (cloud.username && mode !== 'recovery')) mode = 'in';
  editing = null;
  panel = 'main';
  if (cloud.username && !cloud.profile) loadProfile().catch((err) => console.error(err));
  render();
  if (!dlg().open) dlg().showModal();
}

/** Abre la hoja directamente en «Amigos», con el buscador de jugadores listo para escribir. */
export function openFriends() {
  error = '';
  editing = null;
  panel = 'friends';
  render();
  if (!dlg().open) dlg().showModal();
  dlg().querySelector('[name="friend-search"]')?.focus();
}

export function initAccount() {
  const btn = $('#btn-account');
  btn.addEventListener('click', open);
  const peopleBtn = $('#btn-people');
  peopleBtn.addEventListener('click', openFriends);
  // Si se cierra la pregunta sin contestar, se vuelve a preguntar en la próxima sincronización.
  dlg().addEventListener('close', () => {
    draft.password = ''; // la contraseña no se queda guardada al cerrar
    if (mode === 'recovery') mode = 'in';
    if (choice) { const { resolve } = choice; choice = null; resolve(null); }
  });
  onCloudChange(() => {
    btn.dataset.state = cloud.state;
    peopleBtn.hidden = !cloud.username; // buscar jugadores necesita sesión
    btn.title = cloud.username ? `Cuenta: ${cloud.username}` : 'Cuenta';
    if (dlg().open) render();
  });
  initCloud({
    // Se ha abierto el enlace de "nueva contraseña": se pide la nueva.
    recovery: () => {
      mode = 'recovery';
      error = '';
      render();
      if (!dlg().open) dlg().showModal();
    },
    ask: ({ questions, auto, foreign }) => new Promise((resolve) => {
      // Con datos de otra cuenta, lo seguro es quedarse con los de esta.
      const picks = Object.fromEntries(questions.map(({ kind }) => [kind, foreign ? 'cloud' : KINDS[kind].first]));
      choice = { questions, auto, foreign, picks, resolve };
      render();
      if (!dlg().open) dlg().showModal();
    }),
  });
}
