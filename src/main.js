import './styles/index.css';
import { SIGNS, loadFullChart } from './data/alphabet.js';
import { tokenize, groupWords, playbackSequence, countSigns } from './lib/translate.js';
import { Player } from './components/player.js';
import { createSpeech } from './components/speech.js';
import { renderStrip, renderAlphabet, renderVideos, fillDialog, signTags, escapeHtml } from './components/views.js';

const $ = (sel) => document.querySelector(sel);
const el = {
  input: $('#input-text'),
  count: $('#char-count'),
  mic: $('#btn-mic'),
  micStatus: $('#mic-status'),
  clear: $('#btn-clear'),
  share: $('#btn-share'),
  card: $('#stage-card'),
  img: $('#stage-img'),
  raw: $('#stage-raw'),
  letter: $('#stage-letter'),
  tags: $('#stage-tags'),
  progress: $('#progress-bar'),
  play: $('#btn-play'),
  prev: $('#btn-prev'),
  next: $('#btn-next'),
  speed: $('#speed'),
  speedOut: $('#speed-out'),
  readout: $('#readout'),
  strip: $('#strip'),
  grid: $('#alphabet-grid'),
  videos: $('#video-grid'),
  dialog: $('#sign-dialog'),
  dialogImgs: $('#dialog-imgs'),
  dialogLetter: $('#dialog-letter'),
  dialogFacts: $('#dialog-facts'),
  dialogUse: $('#dialog-use'),
  toast: $('#toast'),
};

const state = { text: '', vVariant: 1, tokens: [], seq: [], seqIndexOf: new Map() };

/* ---------------- Escenario ---------------- */
let swapTimer;
function showStep(item, index) {
  // Resaltar en la tira
  el.strip.querySelector('.sign-tile.is-active')?.classList.remove('is-active');
  if (!item) {
    el.card.dataset.state = 'empty';
    el.letter.textContent = '—';
    el.tags.innerHTML = '';
    el.readout.textContent = '';
    el.progress.style.width = '0';
    return;
  }
  const tile = el.strip.querySelector(`.sign-tile[data-seq="${index}"]`);
  tile?.classList.add('is-active');

  if (item.type === 'sign') {
    const s = SIGNS[item.key];
    if (el.img.getAttribute('src') !== s.img) {
      // Transición breve entre señas
      el.card.classList.add('is-swapping');
      clearTimeout(swapTimer);
      swapTimer = setTimeout(() => {
        el.img.src = s.img;
        el.img.alt = `Seña de la letra ${s.label}`;
        el.card.classList.remove('is-swapping');
      }, 70);
    } else {
      el.card.classList.remove('is-swapping');
    }
    el.card.dataset.state = 'sign';
    el.letter.textContent = s.label;
    el.tags.innerHTML = signTags(s);
  } else if (item.type === 'raw') {
    el.card.dataset.state = 'raw';
    el.raw.textContent = item.char;
    el.letter.textContent = item.char;
    el.tags.innerHTML = `<span class="tag">${/\d/.test(item.char) ? 'Número' : 'Signo'} · sin seña</span>`;
  } else {
    el.card.dataset.state = 'raw';
    el.raw.textContent = '·';
    el.letter.textContent = '␣';
    el.tags.innerHTML = '<span class="tag">Pausa entre palabras</span>';
  }

  // Texto con la letra actual resaltada
  const t = state.text;
  const a = item.index, b = item.index + item.length;
  el.readout.innerHTML = item.type === 'pause'
    ? escapeHtml(t)
    : `${escapeHtml(t.slice(0, a))}<mark>${escapeHtml(t.slice(a, b))}</mark>${escapeHtml(t.slice(b))}`;
  const m = el.readout.querySelector('mark');
  if (m) el.readout.scrollTop = Math.max(0, m.offsetTop - el.readout.clientHeight / 2);
  el.progress.style.width = `${((index + 1) / state.seq.length) * 100}%`;
}

const player = new Player({
  onStep: showStep,
  onState: (playing) => {
    el.play.dataset.playing = String(playing);
    el.play.setAttribute('aria-label', playing ? 'Pausar deletreo' : 'Reproducir deletreo');
  },
});

/* ---------------- Traducción en vivo ---------------- */
let urlTimer;
function update({ follow = true } = {}) {
  state.text = el.input.value;
  state.tokens = tokenize(state.text, { vVariant: state.vVariant });
  state.seq = playbackSequence(state.tokens);
  state.seqIndexOf = new Map(state.seq.map((t, i) => [t, i]));
  renderStrip(el.strip, groupWords(state.tokens), state.seqIndexOf);

  const n = countSigns(state.tokens);
  el.count.textContent = `${n} ${n === 1 ? 'seña' : 'señas'}`;
  const empty = !state.seq.length;
  [el.play, el.prev, el.next].forEach((b) => (b.disabled = empty));

  player.setSequence(state.seq, { follow });

  clearTimeout(urlTimer);
  urlTimer = setTimeout(syncUrl, 400);
}

function syncUrl() {
  const url = new URL(location.href);
  if (state.text) url.searchParams.set('t', state.text); else url.searchParams.delete('t');
  if (state.vVariant === 2) url.searchParams.set('v', '2'); else url.searchParams.delete('v');
  history.replaceState(null, '', url);
}

el.input.addEventListener('input', () => update());

el.strip.addEventListener('click', (e) => {
  const tile = e.target.closest('.sign-tile');
  if (!tile) return;
  player.pause();
  player.goTo(Number(tile.dataset.seq));
});

document.querySelectorAll('[data-example]').forEach((b) =>
  b.addEventListener('click', () => {
    el.input.value = b.dataset.example;
    update({ follow: false });
    player.goTo(0);
    player.play();
  }),
);

document.querySelectorAll('input[name="vvar"]').forEach((r) =>
  r.addEventListener('change', () => {
    state.vVariant = Number(r.value);
    update({ follow: false });
  }),
);

el.clear.addEventListener('click', () => {
  el.input.value = '';
  update();
  el.input.focus();
});

/* ---------------- Controles ---------------- */
el.play.addEventListener('click', () => player.toggle());
el.prev.addEventListener('click', () => player.prev());
el.next.addEventListener('click', () => player.next());
const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
function setSpeed() {
  const v = Number(el.speed.value);
  el.speedOut.textContent = `${fmt.format(v)} l/s`;
  player.setSpeed(v);
}
el.speed.addEventListener('input', setSpeed);

document.addEventListener('keydown', (e) => {
  if (e.target.closest('textarea, input, select, [contenteditable], dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ' && !e.target.closest('button, a')) { e.preventDefault(); player.toggle(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); player.next(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); player.prev(); }
});

/* ---------------- Compartir ---------------- */
let toastTimer;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2200);
}
el.share.addEventListener('click', async () => {
  syncUrl();
  try {
    await navigator.clipboard.writeText(location.href);
    toast('Enlace copiado');
  } catch {
    toast('No se pudo copiar el enlace');
  }
});

/* ---------------- Dictado ---------------- */
function micMessage(msg, isError = false) {
  el.micStatus.hidden = !msg;
  el.micStatus.textContent = msg ?? '';
  el.micStatus.classList.toggle('is-error', isError);
}
let micBase = '';
const speech = createSpeech({
  onResult(finalText, interim) {
    el.input.value = micBase + finalText + interim;
    update();
  },
  onState(on) {
    el.mic.setAttribute('aria-pressed', String(on));
    el.mic.querySelector('.btn-label').textContent = on ? 'Detener' : 'Dictar';
    micMessage(on ? 'Escuchando… hablá con naturalidad (español de Argentina).' : null);
  },
  onError(msg) { micMessage(msg, true); },
});
if (!speech) {
  el.mic.disabled = true;
  el.mic.title = 'Tu navegador no admite dictado por voz (probá con Chrome o Edge).';
}
el.mic.addEventListener('click', () => {
  if (!speech) return;
  if (speech.active) { speech.stop(); return; }
  const v = el.input.value;
  micBase = v && !/\s$/.test(v) ? `${v} ` : v;
  try { speech.start(); } catch (err) { micMessage(String(err.message ?? err), true); }
});

/* ---------------- Alfabeto y diálogo ---------------- */
let dialogKey = null;
renderAlphabet(el.grid, (key) => {
  dialogKey = key;
  fillDialog(key, { imgs: el.dialogImgs, letter: el.dialogLetter, facts: el.dialogFacts });
  el.dialog.showModal();
});
el.dialog.addEventListener('click', (e) => { if (e.target === el.dialog) el.dialog.close(); });
el.dialogUse.addEventListener('click', () => {
  const add = dialogKey === 'ñ' ? 'ñ' : dialogKey;
  el.input.value += add.toUpperCase();
  el.dialog.close();
  update();
  toast(`Se agregó “${add.toUpperCase()}”`);
});
const chartDialog = $('#chart-dialog');
$('#chart-open').addEventListener('click', async () => {
  chartDialog.showModal();
  const img = $('#chart-img');
  if (!img.getAttribute('src')) {
    const src = await loadFullChart();
    img.src = src;
    $('#chart-download').href = src;
  }
});
chartDialog.addEventListener('click', (e) => { if (e.target === chartDialog) chartDialog.close(); });

// Si alguna imagen fallara, ocultarla en lugar de mostrar el texto alternativo roto.
document.addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement) e.target.classList.add('is-broken');
}, true);

/* ---------------- Videos ---------------- */
renderVideos(el.videos);

/* ---------------- Inicio ---------------- */
// Precargar todas las señas para transiciones instantáneas.
const preload = () => Object.values(SIGNS).forEach((s) => { const i = new Image(); i.src = s.img; });
('requestIdleCallback' in window ? requestIdleCallback : setTimeout)(preload);

const params = new URLSearchParams(location.search);
if (params.get('v') === '2') { state.vVariant = 2; $('#vvar-2').checked = true; }
if (params.get('t')) el.input.value = params.get('t');
setSpeed();
update({ follow: false });
if (state.seq.length) player.goTo(0);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
