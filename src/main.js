import './styles/index.css';
import { SIGNS, loadFullChart } from './data/alphabet.js';
import { loadLexicon, getSeedLexicon } from './data/lexiconStore.js';
import { translateHybrid, groupWords, playbackSequence, countSigns, countLexical } from './lib/translate.js';
import { Player } from './components/player.js';
import { createSpeech } from './components/speech.js';
import { YouTubeSegmentPlayer } from './components/ytPlayer.js';
import { HumanoidAvatar } from './components/avatar.js';
import { initCurator } from './components/curator.js';
import { VideoLsaPlayer } from './components/videoLsaPlayer.js';
import { initTeacherBot } from './components/teacherBot.js';
import { initYouTubeTrainer } from './components/youtubeTrainer.js';
import { renderStrip, renderAlphabet, renderVideos, fillDialog, signTags, escapeHtml } from './components/views.js';

const $ = (sel) => document.querySelector(sel);
const el = {
  input: $('#input-text'),
  count: $('#char-count'),
  mic: $('#btn-mic'),
  micStatus: $('#mic-status'),
  clear: $('#btn-clear'),
  share: $('#btn-share'),
  glossOrder: $('#gloss-order'),
  card: $('#stage-card'),
  img: $('#stage-img'),
  yt: $('#stage-yt'),
  avatar: $('#stage-avatar'),
  raw: $('#stage-raw'),
  letter: $('#stage-letter'),
  tags: $('#stage-tags'),
  progress: $('#progress-bar'),
  play: $('#btn-play'),
  prev: $('#btn-prev'),
  next: $('#btn-next'),
  loop: $('#btn-loop'),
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
  lexList: $('#lex-list'),
  lexSearch: $('#lex-search'),
  lexCategory: $('#lex-category'),
  lexStats: $('#lex-stats'),
  curatorForm: $('#curator-form'),
  curatorPreview: $('#curator-preview'),
  exportLex: $('#btn-export-lex'),
  importLex: $('#input-import-lex'),
};

const state = {
  text: '',
  vVariant: 1,
  stageMode: 'fingerspell', // 'fingerspell' | 'youtube' | 'avatar'
  glossOrder: false,
  loopCurrent: false,
  lexicon: getSeedLexicon(),
  tokens: [],
  seq: [],
  seqIndexOf: new Map(),
};

let avatar = null;
async function ensureAvatar() {
  if (!avatar) avatar = new HumanoidAvatar(el.avatar);
  await avatar.init();
  avatar.setSpeed(Number(el.speed.value));
  return avatar;
}

const ytPlayer = new YouTubeSegmentPlayer(el.yt, {
  onSegmentEnd: () => {
    if (state.stageMode === 'youtube' && player.playing) {
      player.notifyExternalStepDone();
    }
  },
  onError: (msg) => toast(msg),
});

/* ---------------- Escenario ---------------- */
let swapTimer;
async function showStep(item, index) {
  el.strip.querySelector('.sign-tile.is-active')?.classList.remove('is-active');
  if (!item) {
    ytPlayer.pause();
    avatar?.playStep(null);
    el.card.dataset.state = state.stageMode === 'avatar' ? 'avatar' : 'empty';
    el.letter.textContent = '—';
    el.tags.innerHTML = '';
    el.readout.textContent = '';
    el.progress.style.width = '0';
    return;
  }

  const tile = el.strip.querySelector(`.sign-tile[data-seq="${index}"]`);
  tile?.classList.add('is-active');

  if (state.stageMode === 'avatar') {
    ytPlayer.pause();
    el.card.dataset.state = 'avatar';
    const av = await ensureAvatar();
    av.playStep(item);
    if (item.type === 'lexical') {
      el.letter.textContent = item.gloss;
      el.tags.innerHTML = `<span class="tag tag-lexical">Avatar 3D (Beta) · LSA</span><span class="tag">${escapeHtml(item.char)}</span>`;
    } else if (item.type === 'sign') {
      const s = SIGNS[item.key];
      el.letter.textContent = s.label;
      el.tags.innerHTML = `<span class="tag">Avatar 3D (Beta) · Deletreo</span>${signTags(s)}`;
    } else if (item.type === 'raw') {
      el.letter.textContent = item.char;
      el.tags.innerHTML = '<span class="tag">Carácter sin seña</span>';
    } else {
      el.letter.textContent = '␣';
      el.tags.innerHTML = '<span class="tag">Pausa</span>';
    }
  } else if (item.type === 'lexical' && state.stageMode === 'youtube' && item.entry?.youtube?.videoId) {
    const yt = item.entry.youtube;
    el.card.dataset.state = 'youtube';
    el.letter.textContent = item.gloss;
    el.tags.innerHTML = `<span class="tag tag-lexical">YouTube (Beta) · ${escapeHtml(yt.channel)}</span><span class="tag">${yt.start}s–${yt.end}s</span>`;
    ytPlayer.playSegment(yt, { autoplay: player.playing || true });
  } else if (item.type === 'lexical') {
    // Seña léxica sin video YouTube: usar Avatar 3D como respaldo
    ytPlayer.pause();
    el.card.dataset.state = 'avatar';
    const av = await ensureAvatar();
    av.playStep(item);
    el.letter.textContent = item.gloss;
    el.tags.innerHTML = `<span class="tag tag-lexical">Avatar 3D (Beta) · LSA</span>`;
  } else if (item.type === 'sign') {
    ytPlayer.pause();
    const s = SIGNS[item.key];
    if (el.img.getAttribute('src') !== s.img) {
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
    ytPlayer.pause();
    el.card.dataset.state = 'raw';
    el.raw.textContent = item.char;
    el.letter.textContent = item.char;
    el.tags.innerHTML = `<span class="tag">${/\d/.test(item.char) ? 'Número' : 'Signo'} · sin seña</span>`;
  } else {
    ytPlayer.pause();
    el.card.dataset.state = 'raw';
    el.raw.textContent = '·';
    el.letter.textContent = '␣';
    el.tags.innerHTML = '<span class="tag">Pausa entre palabras</span>';
  }

  // Texto con la palabra/letra actual resaltada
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
    el.play.setAttribute('aria-label', playing ? 'Pausar secuencia' : 'Reproducir secuencia');
    if (!playing) ytPlayer.pause();
  },
  getStepDuration: (item, lps) => {
    if (item?.type === 'lexical') {
      const rate = Math.max(0.5, lps / 1.25);
      if (state.stageMode === 'youtube' && item.entry?.youtube) {
        const seg = Math.max(1.2, item.entry.youtube.end - item.entry.youtube.start);
        // Margen extra para carga del iframe; ytPlayer.onSegmentEnd suele adelantar antes
        return ((seg + 1.2) * 1000) / rate;
      }
      return ((item.entry?.avatar?.duration ?? 1.5) * 1000) / rate;
    }
    return null;
  },
});

/* ---------------- Traducción en vivo ---------------- */
let urlTimer;
function update({ follow = true } = {}) {
  state.text = el.input.value;
  const engineMode = state.stageMode === 'fingerspell' ? 'fingerspell' : 'hybrid';
  state.tokens = translateHybrid(state.text, {
    lexicon: state.lexicon,
    vVariant: state.vVariant,
    mode: engineMode,
    glossOrder: state.glossOrder,
  });
  state.seq = playbackSequence(state.tokens);
  state.seqIndexOf = new Map(state.seq.map((t, i) => [t, i]));
  renderStrip(el.strip, groupWords(state.tokens), state.seqIndexOf);

  const n = countSigns(state.tokens);
  const lexN = countLexical(state.tokens);
  el.count.textContent = lexN > 0
    ? `${lexN} ${lexN === 1 ? 'seña LSA' : 'señas LSA'} · ${n} total`
    : `${n} ${n === 1 ? 'seña' : 'señas'}`;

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
  if (state.stageMode !== 'fingerspell') url.searchParams.set('m', state.stageMode); else url.searchParams.delete('m');
  if (state.glossOrder) url.searchParams.set('g', '1'); else url.searchParams.delete('g');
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

document.querySelectorAll('input[name="stage-mode"]').forEach((r) =>
  r.addEventListener('change', async () => {
    state.stageMode = r.value;
    if (state.stageMode === 'avatar') {
      await ensureAvatar();
    } else {
      ytPlayer.pause();
    }
    update({ follow: false });
  }),
);

el.glossOrder.addEventListener('change', () => {
  state.glossOrder = el.glossOrder.checked;
  update({ follow: false });
});

el.clear.addEventListener('click', () => {
  el.input.value = '';
  update();
  el.input.focus();
});

/* ---------------- Controles ---------------- */
el.play.addEventListener('click', () => player.toggle());
el.prev.addEventListener('click', () => player.prev());
el.next.addEventListener('click', () => player.next());
el.loop.addEventListener('click', () => {
  state.loopCurrent = !state.loopCurrent;
  el.loop.setAttribute('aria-pressed', String(state.loopCurrent));
  player.setLoopCurrent(state.loopCurrent);
  ytPlayer.setLoop(state.loopCurrent);
  toast(state.loopCurrent ? 'Repetición de seña activada' : 'Repetición desactivada');
});

const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
function setSpeed() {
  const v = Number(el.speed.value);
  el.speedOut.textContent = `${fmt.format(v)} l/s`;
  player.setSpeed(v);
  ytPlayer.setRate(v / 1.25);
  avatar?.setSpeed(v);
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

document.addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement) e.target.classList.add('is-broken');
}, true);

/* ---------------- Videos, Traducción simultánea LSA y Curador ---------------- */
const videoLsaPlayer = new VideoLsaPlayer($('#video-lsa-dialog'), {
  getLexicon: () => state.lexicon,
  onLexiconChanged: async () => {
    state.lexicon = await loadLexicon();
    curator.refresh();
    update({ follow: false });
  },
  onToast: toast,
});

renderVideos(el.videos, {
  onOpenLsa: (video) => {
    player.pause();
    videoLsaPlayer.open(video);
  },
});

const curator = initCurator({
  listEl: el.lexList,
  searchEl: el.lexSearch,
  categoryEl: el.lexCategory,
  statusEl: $('#lex-status'),
  statsEl: el.lexStats,
  formEl: el.curatorForm,
  previewEl: el.curatorPreview,
  exportBtn: el.exportLex,
  proposeBtn: $('#btn-propose-github'),
  importInput: el.importLex,
  getLexicon: () => state.lexicon,
  onLexiconChanged: async () => {
    state.lexicon = await loadLexicon();
    update({ follow: false });
  },
  onTryPhrase: (phrase) => {
    if (state.stageMode === 'fingerspell') {
      state.stageMode = 'youtube';
      const ytRadio = $('#mode-youtube');
      if (ytRadio) ytRadio.checked = true;
    }
    el.input.value = phrase;
    update({ follow: false });
    player.goTo(0);
    player.play();
    document.querySelector('#traductor')?.scrollIntoView({ behavior: 'smooth' });
  },
  onToast: toast,
});

const teacherBot = initTeacherBot({
  chatEl: $('#bot-chat'),
  chatFormEl: $('#bot-chat-form'),
  chatInputEl: $('#bot-chat-input'),
  quickRepliesEl: $('#bot-quick-replies'),
  profileFormEl: $('#teacher-profile-form'),
  wordInputEl: $('#teach-word'),
  synonymsInputEl: $('#teach-synonyms'),
  faceSelectEl: $('#teach-face'),
  notesInputEl: $('#teach-notes'),
  videoEl: $('#teach-video'),
  canvasEl: $('#teach-canvas'),
  camStatusEl: $('#teach-cam-status'),
  avatarMountEl: $('#teach-avatar'),
  btnCamToggle: $('#btn-cam-toggle'),
  btnRecord: $('#btn-cam-record'),
  btnReplay: $('#btn-cam-replay'),
  btnApprove: $('#btn-cam-approve'),
  btnExportMy: $('#btn-export-my-translator'),
  btnProposeMy: $('#btn-propose-my-signs'),
  mirrorToggleEl: $('#teach-mirror'),
  countdownEl: $('#teach-countdown'),
  diagnosticsEl: $('#teach-diagnostics'),
  btnTestDemo: $('#btn-cam-demo'),
  statsEl: $('#teacher-stats'),
  getLexicon: () => state.lexicon,
  onLexiconChanged: async () => {
    state.lexicon = await loadLexicon();
    curator.refresh();
    ytTrainer.refresh();
    update({ follow: false });
  },
  onToast: toast,
});

const ytTrainer = initYouTubeTrainer({
  rootEl: $('#entrenar-youtube'),
  catalogSelectEl: $('#yt-train-catalog'),
  btnNextUntrained: $('#yt-train-next'),
  urlInputEl: $('#yt-train-url'),
  wordInputEl: $('#yt-train-word'),
  startInputEl: $('#yt-train-start'),
  endInputEl: $('#yt-train-end'),
  channelInputEl: $('#yt-train-channel'),
  speedSelectEl: $('#yt-train-speed'),
  btnLoadYt: $('#yt-train-load'),
  ytMountEl: $('#yt-train-player'),
  modeRadios: document.querySelectorAll('input[name="yt-train-mode"]'),
  modePanels: {
    cropRow: $('#yt-mode-crop-row'),
    camBox: $('#yt-train-cam-box'),
    liveControls: $('#yt-mode-live-controls'),
    importPanel: $('#yt-mode-import'),
    splitEl: $('#yt-train-split'),
  },
  cropSelectEl: $('#yt-train-crop'),
  videoEl: $('#yt-train-video'),
  canvasEl: $('#yt-train-canvas'),
  captureStatusEl: $('#yt-train-status'),
  btnStartCapture: $('#yt-train-start-cap'),
  btnRecord: $('#yt-train-record'),
  btnStopCapture: $('#yt-train-stop-cap'),
  fileInputEl: $('#yt-train-file'),
  btnLoadSamplePose: $('#yt-train-sample'),
  btnCopyCmd: $('#yt-train-copy-cmd'),
  cmdPreviewEl: $('#yt-train-cmd'),
  avatarMountEl: $('#yt-train-avatar'),
  diagnosticsEl: $('#yt-train-diagnostics'),
  btnReplay: $('#yt-train-replay'),
  btnSave: $('#yt-train-save'),
  btnPropose: $('#yt-train-propose'),
  statsEl: $('#yt-train-stats'),
  getLexicon: () => state.lexicon,
  onLexiconChanged: async () => {
    state.lexicon = await loadLexicon();
    curator.refresh();
    teacherBot.refresh();
    update({ follow: false });
  },
  onToast: toast,
});

/* ---------------- Versión Móvil / Ordenador ---------------- */
const VIEW_MODE_KEY = 'lsa-view-mode-v1';
const mobileNavEl = $('#mobile-nav');

function detectDefaultViewMode() {
  const qp = new URLSearchParams(location.search).get('view');
  if (qp === 'mobile' || qp === 'desktop') return qp;
  try {
    const saved = localStorage.getItem(VIEW_MODE_KEY);
    if (saved === 'mobile' || saved === 'desktop') return saved;
  } catch {}
  return window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop';
}

function applyViewMode(mode, { persist = false, notify = false } = {}) {
  const m = mode === 'mobile' ? 'mobile' : 'desktop';
  document.body.classList.toggle('view-mobile', m === 'mobile');
  document.body.classList.toggle('view-desktop', m === 'desktop');
  const radio = $(`#view-${m}`);
  if (radio) radio.checked = true;
  if (persist) {
    try { localStorage.setItem(VIEW_MODE_KEY, m); } catch {}
    const url = new URL(location.href);
    url.searchParams.set('view', m);
    history.replaceState(null, '', url);
  }
  requestAnimationFrame(() => avatar?.resize());
  if (notify) toast(m === 'mobile' ? 'Versión móvil activada' : 'Versión ordenador activada');
}

document.querySelectorAll('input[name="view-mode"]').forEach((r) =>
  r.addEventListener('change', () => applyViewMode(r.value, { persist: true, notify: true })),
);

if (mobileNavEl) {
  const navLinks = [...mobileNavEl.querySelectorAll('a[data-nav-target]')];
  const setActiveNav = (id) => {
    navLinks.forEach((a) => a.classList.toggle('is-active', a.dataset.navTarget === id));
  };
  mobileNavEl.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-nav-target]');
    if (a) setActiveNav(a.dataset.navTarget);
  });
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver((entries) => {
      const visible = entries.filter((en) => en.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      if (visible[0]?.target?.id) setActiveNav(visible[0].target.id);
    }, { rootMargin: '-20% 0px -55% 0px', threshold: [0.1, 0.4] });
    navLinks.forEach((a) => {
      const sec = document.getElementById(a.dataset.navTarget);
      if (sec) io.observe(sec);
    });
  }
}

applyViewMode(detectDefaultViewMode(), { persist: false });

/* ---------------- Inicio ---------------- */
const preload = () => Object.values(SIGNS).forEach((s) => { const i = new Image(); i.src = s.img; });
('requestIdleCallback' in window ? requestIdleCallback : setTimeout)(preload);

const params = new URLSearchParams(location.search);
if (params.get('v') === '2') { state.vVariant = 2; $('#vvar-2').checked = true; }
if (params.get('m') === 'youtube' || params.get('m') === 'avatar') {
  state.stageMode = params.get('m');
  const radio = $(`#mode-${state.stageMode}`);
  if (radio) radio.checked = true;
}
if (params.get('g') === '1') {
  state.glossOrder = true;
  el.glossOrder.checked = true;
}
if (params.get('t')) el.input.value = params.get('t');

setSpeed();
loadLexicon().then((lex) => {
  state.lexicon = lex;
  curator.refresh();
  teacherBot.refresh();
  ytTrainer.refresh();
  update({ follow: false });
  if (state.seq.length) player.goTo(0);
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
