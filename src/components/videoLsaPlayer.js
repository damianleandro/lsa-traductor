/**
 * Reproductor de Video con opción "Traducción automática · LSA" simultánea.
 * Sincroniza el tiempo real del video de YouTube (IFrame API) con:
 *  - Un intérprete virtual 3D (Avatar humanoide en ventana PiP sobre el video)
 *  - Subtítulos + glosas LSA en vivo
 *  - Lista interactiva del dataset temporizado (click para saltar, importar .vtt/.srt,
 *    guardar un tramo en la BD léxica o exportar el dataset anotado en JSON).
 */
import { HumanoidAvatar } from './avatar.js';
import { translateHybrid, playbackSequence } from '../lib/translate.js';
import { parseYouTubeId, saveCustomSign } from '../data/lexiconStore.js';
import {
  getTranscriptForVideo,
  parseSubtitleFile,
  findActiveCue,
  buildVideoDatasetEntry,
} from '../data/videoTranscripts.js';
import { escapeHtml } from './views.js';

let ytApiPromise = null;
function loadYtApi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    tag.onerror = () => reject(new Error('No se pudo cargar YouTube IFrame API'));
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export class VideoLsaPlayer {
  constructor(dialogEl, { getLexicon, onLexiconChanged, onToast } = {}) {
    this.dialog = dialogEl;
    this.getLexicon = getLexicon ?? (() => []);
    this.onLexiconChanged = onLexiconChanged ?? (async () => {});
    this.onToast = onToast ?? (() => {});

    this.el = {
      title: dialogEl.querySelector('#vlsa-title'),
      channel: dialogEl.querySelector('#vlsa-channel'),
      ytMount: dialogEl.querySelector('#vlsa-yt-mount'),
      pip: dialogEl.querySelector('#vlsa-pip'),
      avatarMount: dialogEl.querySelector('#vlsa-avatar'),
      pipGloss: dialogEl.querySelector('#vlsa-pip-gloss'),
      caption: dialogEl.querySelector('#vlsa-caption'),
      glossBar: dialogEl.querySelector('#vlsa-glosses'),
      autoToggle: dialogEl.querySelector('#vlsa-auto-toggle'),
      cuesList: dialogEl.querySelector('#vlsa-cues'),
      stats: dialogEl.querySelector('#vlsa-stats'),
      urlInput: dialogEl.querySelector('#vlsa-url'),
      loadUrlBtn: dialogEl.querySelector('#vlsa-load-url'),
      subInput: dialogEl.querySelector('#vlsa-sub-file'),
      exportBtn: dialogEl.querySelector('#vlsa-export'),
    };

    this.video = null;
    this.cues = [];
    this.dataset = null;
    this.autoLsa = true;
    this.ytPlayer = null;
    this.ytReady = false;
    this.avatar = null;
    this.pollTimer = null;
    this.cueSignTimer = null;
    this.activeCueIndex = -1;

    this.#bindEvents();
  }

  #bindEvents() {
    this.dialog.addEventListener('close', () => this.stop());
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });

    this.el.autoToggle.addEventListener('change', async () => {
      this.autoLsa = this.el.autoToggle.checked;
      this.el.pip.hidden = !this.autoLsa;
      if (this.autoLsa) {
        await this.#ensureAvatar();
        if (this.activeCueIndex >= 0) this.#signCue(this.cues[this.activeCueIndex]);
        this.onToast('Traducción automática LSA activada');
      } else {
        clearTimeout(this.cueSignTimer);
        this.avatar?.playStep(null);
        this.onToast('Traducción automática LSA desactivada');
      }
    });

    this.el.cuesList.addEventListener('click', async (e) => {
      const saveBtn = e.target.closest('.vlsa-save-cue');
      if (saveBtn) {
        e.stopPropagation();
        const idx = Number(saveBtn.dataset.idx);
        const cue = this.cues[idx];
        if (!cue || !this.video) return;
        try {
          const entry = await saveCustomSign({
            phrases: cue.text.split(/[,.¿?¡!]/)[0].trim().slice(0, 48),
            videoId: this.video.id,
            start: cue.start,
            end: cue.end,
            channel: this.video.channel,
            title: this.video.title,
            notes: `Capturado desde traducción simultánea (${fmtTime(cue.start)}–${fmtTime(cue.end)})`,
          });
          await this.onLexiconChanged();
          this.#rebuildDataset();
          this.onToast(`Tramo guardado en BD como «${entry.gloss}»`);
        } catch (err) {
          this.onToast(String(err?.message ?? err));
        }
        return;
      }

      const row = e.target.closest('.vlsa-cue-row');
      if (!row) return;
      const idx = Number(row.dataset.idx);
      const cue = this.cues[idx];
      if (!cue) return;
      if (this.ytPlayer && this.ytReady) {
        try {
          this.ytPlayer.seekTo(cue.start, true);
          this.ytPlayer.playVideo();
        } catch {}
      }
      this.#activateCue(idx);
    });

    this.el.loadUrlBtn.addEventListener('click', () => {
      const id = parseYouTubeId(this.el.urlInput.value);
      if (!id) {
        this.onToast('Ingresá una URL o ID válido de YouTube');
        return;
      }
      this.open({
        id,
        title: `Video de YouTube (${id})`,
        channel: 'Video externo · YouTube',
      });
    });

    this.el.subInput.addEventListener('change', async () => {
      const file = this.el.subInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseSubtitleFile(text);
        if (!parsed.length) throw new Error('No se encontraron subtítulos válidos en el archivo.');
        this.cues = parsed;
        this.activeCueIndex = -1;
        this.#rebuildDataset();
        this.onToast(`Se cargaron ${parsed.length} subtítulos temporizados`);
      } catch (err) {
        this.onToast(String(err?.message ?? err));
      } finally {
        this.el.subInput.value = '';
      }
    });

    this.el.exportBtn.addEventListener('click', () => {
      if (!this.dataset) return;
      const blob = new Blob([JSON.stringify(this.dataset, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lsa-dataset-${this.video?.id || 'video'}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.onToast('Dataset del video exportado (JSON)');
    });
  }

  async #ensureAvatar() {
    if (!this.avatar) this.avatar = new HumanoidAvatar(this.el.avatarMount);
    await this.avatar.init();
    this.avatar.resize();
  }

  #rebuildDataset() {
    if (!this.video) return;
    this.dataset = buildVideoDatasetEntry(this.video, this.cues, this.getLexicon());
    const { cuesCount, uniqueGlosses } = this.dataset.stats;
    this.el.stats.textContent = `${cuesCount} segmentos temporizados · ${uniqueGlosses} glosas LSA detectadas`;

    if (!this.dataset.cues.length) {
      this.el.cuesList.innerHTML = '<p class="strip-empty">Este video no tiene subtítulos cargados todavía. Podés importar un archivo <code>.vtt</code> o <code>.srt</code> arriba.</p>';
      return;
    }

    const frag = document.createDocumentFragment();
    this.dataset.cues.forEach((cue, idx) => {
      const row = document.createElement('div');
      row.className = 'vlsa-cue-row';
      row.dataset.idx = String(idx);
      const glossHtml = cue.glosses.length
        ? cue.glosses.map((g) => `<span class="vlsa-gloss-chip">${escapeHtml(g)}</span>`).join('')
        : '<span class="vlsa-gloss-chip is-spell">Deletreo CAS</span>';
      row.innerHTML = `
        <div class="vlsa-cue-head">
          <span class="vlsa-time">${fmtTime(cue.start)} – ${fmtTime(cue.end)}</span>
          <button type="button" class="chip vlsa-save-cue" data-idx="${idx}" title="Guardar este segmento en la base de señas">+ BD</button>
        </div>
        <p class="vlsa-cue-text">${escapeHtml(cue.text)}</p>
        <div class="vlsa-cue-glosses">${glossHtml}</div>
      `;
      frag.append(row);
    });
    this.el.cuesList.replaceChildren(frag);
  }

  #activateCue(index) {
    if (index === this.activeCueIndex) return;
    this.activeCueIndex = index;
    this.el.cuesList.querySelector('.vlsa-cue-row.is-active')?.classList.remove('is-active');

    const cue = this.cues[index];
    if (!cue) {
      this.el.caption.textContent = 'Reproducí el video o tocá cualquier segmento para ver la traducción simultánea en LSA.';
      this.el.glossBar.innerHTML = '';
      this.el.pipGloss.textContent = 'LSA';
      this.avatar?.playStep(null);
      return;
    }

    const row = this.el.cuesList.querySelector(`.vlsa-cue-row[data-idx="${index}"]`);
    row?.classList.add('is-active');
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

    this.el.caption.textContent = cue.text;
    const enriched = this.dataset?.cues?.[index];
    const glosses = enriched?.glosses ?? [];
    this.el.glossBar.innerHTML = glosses.length
      ? glosses.map((g) => `<span class="vlsa-gloss-chip">${escapeHtml(g)}</span>`).join('')
      : '<span class="vlsa-gloss-chip is-spell">Dactilología</span>';

    if (this.autoLsa) this.#signCue(cue);
  }

  #signCue(cue) {
    clearTimeout(this.cueSignTimer);
    if (!cue || !this.autoLsa) return;
    const tokens = translateHybrid(cue.text, {
      lexicon: this.getLexicon(),
      mode: 'hybrid',
      glossOrder: true,
    });
    const seq = playbackSequence(tokens).filter((t) => t.type === 'lexical' || t.type === 'sign');
    if (!seq.length) {
      this.avatar?.playStep(null);
      return;
    }

    const cueMs = Math.max(1200, (cue.end - cue.start) * 1000);
    const stepMs = Math.max(380, Math.min(1300, cueMs / seq.length));
    let i = 0;

    const run = () => {
      if (!this.autoLsa || i >= seq.length) return;
      const item = seq[i++];
      this.el.pipGloss.textContent = item.type === 'lexical' ? item.gloss : item.char.toUpperCase();
      this.avatar?.playStep(item);
      this.cueSignTimer = setTimeout(run, stepMs);
    };
    run();
  }

  async #mountYouTube(videoId) {
    this.ytReady = false;
    this.el.ytMount.innerHTML = '<div class="vlsa-yt-slot"></div>';
    try {
      const YT = await loadYtApi();
      const slot = this.el.ytMount.querySelector('.vlsa-yt-slot');
      this.ytPlayer = new YT.Player(slot, {
        host: 'https://www.youtube-nocookie.com',
        videoId,
        playerVars: {
          autoplay: 1,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          cc_lang_pref: 'es',
        },
        events: {
          onReady: () => { this.ytReady = true; },
        },
      });
    } catch {
      this.el.ytMount.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&cc_lang_pref=es" title="Video LSA" allow="autoplay; encrypted-media" allowfullscreen></iframe>`;
    }
  }

  #startSyncPoll() {
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      if (!this.ytPlayer || !this.ytReady) return;
      try {
        const t = this.ytPlayer.getCurrentTime?.();
        if (typeof t !== 'number') return;
        const found = findActiveCue(this.cues, t);
        if (found) this.#activateCue(found.index);
      } catch {}
    }, 180);
  }

  async open(video) {
    this.stop();
    this.video = video;
    this.cues = getTranscriptForVideo(video.id);
    this.activeCueIndex = -1;

    this.el.title.textContent = video.title;
    this.el.channel.textContent = video.channel;
    this.el.urlInput.value = `https://www.youtube.com/watch?v=${video.id}`;
    this.el.autoToggle.checked = this.autoLsa;
    this.el.pip.hidden = !this.autoLsa;

    this.#rebuildDataset();
    if (!this.dialog.open) this.dialog.showModal();

    if (this.autoLsa) await this.#ensureAvatar();
    await this.#mountYouTube(video.id);
    this.#startSyncPoll();
    if (this.cues.length) this.#activateCue(0);
  }

  stop() {
    clearInterval(this.pollTimer);
    clearTimeout(this.cueSignTimer);
    this.pollTimer = null;
    this.cueSignTimer = null;
    try { this.ytPlayer?.destroy?.(); } catch {}
    this.ytPlayer = null;
    this.ytReady = false;
    this.avatar?.playStep(null);
  }
}
