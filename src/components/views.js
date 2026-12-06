import { SIGNS, ALPHABET_ORDER, SIGN_V_BOTH } from '../data/alphabet.js';
import { VIDEOS, thumbFor } from '../data/videos.js';

const PLACE_LABEL = {
  ojo: 'junto al ojo', pecho: 'sobre el pecho', mejilla: 'en la mejilla', rostro: 'delante del rostro',
  mentón: 'en el mentón', cuello: 'en el cuello', labios: 'sobre los labios', nariz: 'en la nariz',
};

export const ICONS = {
  motion: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h12M12 6l6 6-6 6"/></svg>',
  place: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="10" r="3"/><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/></svg>',
};

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function signTags(sign) {
  if (!sign) return '';
  let html = '';
  if (sign.motion) html += `<span class="tag tag-motion">${ICONS.motion}Con movimiento</span>`;
  if (sign.place) html += `<span class="tag tag-place">${ICONS.place}${PLACE_LABEL[sign.place] ?? sign.place}</span>`;
  if (sign.variant) html += `<span class="tag">Variante ${sign.variant}</span>`;
  return html;
}

/** Tira de señas agrupadas por palabra o seña léxica. */
export function renderStrip(container, words, seqIndexOf) {
  if (!words.length) {
    container.innerHTML = '<p class="strip-empty">Todavía no hay texto. Escribí algo arriba o elegí un ejemplo.</p>';
    return;
  }
  const frag = document.createDocumentFragment();
  for (const word of words) {
    const isLexical = word.length === 1 && word[0].type === 'lexical';
    const w = document.createElement('div');
    w.className = isLexical ? 'word word-lexical' : 'word';
    const signs = document.createElement('div');
    signs.className = 'word-signs';
    let label = '';
    for (const t of word) {
      label += t.char;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sign-tile';
      b.dataset.seq = seqIndexOf.get(t);
      if (t.type === 'lexical') {
        b.classList.add('is-lexical');
        b.dataset.id = t.id;
        b.setAttribute('aria-label', `Seña LSA ${t.gloss} (${t.char})`);
        const hasYt = Boolean(t.entry?.youtube?.videoId);
        b.innerHTML = `<span class="lex-tile-badge">${hasYt ? 'YT · 3D' : '3D'}</span><strong class="lex-tile-gloss">${escapeHtml(t.gloss)}</strong><span class="lex-tile-sub">${escapeHtml(t.entry?.youtube?.channel?.split('·')[0]?.trim() || 'LSA')}</span>`;
      } else if (t.type === 'sign') {
        const s = SIGNS[t.key];
        b.dataset.key = t.key;
        b.setAttribute('aria-label', `Letra ${s.label}`);
        b.innerHTML = `<img src="${s.img}" alt="" width="70" height="70" loading="lazy" decoding="async"><span>${s.label}</span>`;
      } else {
        b.classList.add('is-raw');
        b.setAttribute('aria-label', `Carácter ${t.char} (sin seña)`);
        b.innerHTML = `<span class="raw-glyph">${escapeHtml(t.char)}</span><span>&nbsp;</span>`;
      }
      signs.append(b);
    }
    const l = document.createElement('span');
    l.className = 'word-label';
    l.textContent = label;
    w.append(signs, l);
    frag.append(w);
  }
  container.replaceChildren(frag);
}

export function renderAlphabet(container, onOpen) {
  const frag = document.createDocumentFragment();
  for (const key of ALPHABET_ORDER) {
    const s = key === 'v' ? { ...SIGNS.v1, img: SIGN_V_BOTH, variant: null } : SIGNS[key];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'alpha-card';
    b.id = `alpha-${key === 'ñ' ? 'enie' : key}`;
    b.setAttribute('aria-label', `Ver seña de la letra ${s.label}`);
    b.innerHTML = `<img src="${s.img}" alt="Seña de la letra ${s.label}" width="110" height="110" loading="lazy" decoding="async">
      <span class="alpha-letter">${s.label}</span>${s.motion ? '<span class="alpha-dot" title="Con movimiento"></span>' : ''}`;
    b.addEventListener('click', () => onOpen(key));
    frag.append(b);
  }
  container.replaceChildren(frag);
}

export function fillDialog(key, { imgs, letter, facts }) {
  const keys = key === 'v' ? ['v1', 'v2'] : [key];
  imgs.classList.toggle('is-double', keys.length > 1);
  imgs.innerHTML = keys.map((k) => {
    const s = SIGNS[k];
    const cap = s.variant ? `<figcaption>Variante ${s.variant}</figcaption>` : '';
    return `<figure><img src="${s.img}" alt="Seña de la letra ${s.label}${s.variant ? ` variante ${s.variant}` : ''}" width="260" height="260">${cap}</figure>`;
  }).join('');
  const main = SIGNS[keys[0]];
  letter.textContent = main.label;
  const items = [];
  if (key === 'v') items.push('Dos variantes, según la región en que se use');
  if (main.motion) items.push('Incluye movimiento (seguí la flecha de la ilustración)');
  const place = SIGNS[keys.at(-1)].place;
  if (place) items.push(`Se articula ${PLACE_LABEL[place] ?? place}${key === 'v' ? ' (variante 2)' : ''}`);
  if (key === 'ch') items.push('Dígrafo con seña propia en el alfabeto argentino');
  if (key === 'ñ') items.push('Letra propia del español, con seña específica');
  if (!items.length) items.push('Configuración estática de la mano');
  facts.innerHTML = items.map((t) => `<li>${t}</li>`).join('');
}

import { getTranscriptForVideo } from '../data/videoTranscripts.js';

export function renderVideos(container, { onOpenLsa } = {}) {
  const frag = document.createDocumentFragment();
  for (const v of VIDEOS) {
    const cuesCount = getTranscriptForVideo(v.id).length;
    const card = document.createElement('article');
    card.className = 'video-card';
    card.innerHTML = `
      <div class="video-frame">
        <button class="video-poster" type="button" id="video-${v.id}" aria-label="Reproducir: ${escapeHtml(v.title)}">
          <img src="${thumbFor(v.id)}" alt="" decoding="async" width="480" height="270">
          <span class="video-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg></span>
          <span class="video-duration">${v.duration}</span>
        </button>
      </div>
      <div class="video-body">
        <div class="video-top-meta">
          <span class="video-tag">${escapeHtml(v.tag)}</span>
          ${cuesCount ? `<span class="video-dataset-badge">${cuesCount} tramos LSA</span>` : ''}
        </div>
        <h3 class="video-title">${escapeHtml(v.title)}</h3>
        <span class="video-channel">${escapeHtml(v.channel)}</span>
        <div class="video-card-actions">
          <button type="button" class="btn btn-primary btn-sm video-open-lsa">Traducción automática · LSA</button>
        </div>
      </div>`;
    card.querySelector('.video-poster').addEventListener('click', (e) => {
      const frame = document.createElement('iframe');
      frame.src = `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0&cc_lang_pref=es`;
      frame.title = v.title;
      frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      frame.allowFullscreen = true;
      e.currentTarget.replaceWith(frame);
    }, { once: true });
    card.querySelector('.video-open-lsa').addEventListener('click', () => onOpenLsa?.(v));
    frag.append(card);
  }
  container.replaceChildren(frag);
}
