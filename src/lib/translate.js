/**
 * Motor de traducción: texto en español → secuencia de señas del
 * Alfabeto Manual Argentino.
 *
 * Reglas:
 *  - Se ignoran mayúsculas y tildes (á→a, ü→u), pero la Ñ se conserva.
 *  - "ch" se deletrea con la seña propia CH (dígrafo presente en la lámina CAS).
 *  - "ll" y "rr" no tienen seña propia en la lámina: se deletrean L+L / R+R.
 *  - La V usa la variante elegida (1 o 2).
 *  - Dígitos, signos y otros caracteres se devuelven como `raw` (sin seña).
 */

/** Normaliza conservando la ñ. Devuelve minúsculas sin diacríticos. */
export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/ñ/g, '\u0000') // proteger ñ
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0000/g, 'ñ');
}

const LETTER = /[a-zñ]/;
const SPACE = /\s/;

/**
 * Convierte el texto en una lista de tokens.
 * Cada token conserva `index` (posición en el texto original) y `length`
 * para poder resaltar el carácter correspondiente durante la reproducción.
 *
 * @returns {Array<
 *   | {type:'sign', key:string, char:string, index:number, length:number}
 *   | {type:'raw',  char:string, index:number, length:number}
 *   | {type:'space', index:number, length:number}
 * >}
 */
export function tokenize(text, { vVariant = 1 } = {}) {
  const src = String(text ?? '');
  // Normalizamos carácter a carácter para mantener el índice original.
  const chars = [...src];
  const norm = chars.map((c) => normalize(c));
  const out = [];
  let offset = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = norm[i];
    const len = chars[i].length;
    if (c.length === 1 && LETTER.test(c)) {
      if (c === 'c' && norm[i + 1] === 'h') {
        out.push({ type: 'sign', key: 'ch', char: chars[i] + chars[i + 1], index: offset, length: len + chars[i + 1].length });
        offset += len + chars[i + 1].length;
        i++;
        continue;
      }
      const key = c === 'v' ? `v${vVariant === 2 ? 2 : 1}` : c;
      out.push({ type: 'sign', key, char: chars[i], index: offset, length: len });
    } else if (SPACE.test(chars[i])) {
      const prev = out[out.length - 1];
      if (prev?.type === 'space') prev.length += len;
      else out.push({ type: 'space', index: offset, length: len });
    } else {
      out.push({ type: 'raw', char: chars[i], index: offset, length: len });
    }
    offset += len;
  }
  return out;
}

/**
 * Agrupa tokens en palabras o señas léxicas (para la vista "tira de señas").
 * Los espacios separan grupos; cada seña léxica forma su propio bloque.
 */
export function groupWords(tokens) {
  const words = [];
  let cur = [];
  for (const t of tokens) {
    if (t.type === 'space') {
      if (cur.length) words.push(cur);
      cur = [];
    } else if (t.type === 'lexical') {
      if (cur.length) {
        words.push(cur);
        cur = [];
      }
      words.push([t]);
    } else {
      cur.push(t);
    }
  }
  if (cur.length) words.push(cur);
  return words;
}

/** Secuencia "reproducible": señas léxicas, dactilología y caracteres, con pausas entre bloques. */
export function playbackSequence(tokens) {
  const seq = [];
  for (const t of tokens) {
    if (t.type === 'space') {
      if (seq.length && seq[seq.length - 1].type !== 'pause') seq.push({ type: 'pause', index: t.index, length: t.length });
    } else {
      seq.push(t);
    }
  }
  while (seq.length && seq[seq.length - 1].type === 'pause') seq.pop();
  return seq;
}

export function countSigns(tokens) {
  return tokens.reduce((n, t) => n + (t.type === 'sign' || t.type === 'lexical' ? 1 : 0), 0);
}

export function countLexical(tokens) {
  return tokens.reduce((n, t) => n + (t.type === 'lexical' ? 1 : 0), 0);
}

/* =========================================================================
   Motor Híbrido LSA: Léxico (n-gramas + lemas) + Glosa LSA + Fallback CAS
   ========================================================================= */

const STOP_WORDS_GLOSS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'de', 'del', 'al', 'en', 'y', 'e', 'o', 'u', 'que', 'es', 'son', 'ser',
]);

const TIME_GLOSSES = new Set(['HOY', 'MAÑANA', 'MANANA', 'AYER', 'AHORA', 'DIA', 'SIEMPRE']);

function normalizePhrase(text) {
  return normalize(text)
    .replace(/[^a-zñ0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Genera candidatos de lematización ligera en español (plurales y terminaciones simples). */
function lemmaCandidates(word) {
  const out = [word];
  if (word.length > 4 && word.endsWith('es')) out.push(word.slice(0, -2));
  if (word.length > 3 && word.endsWith('s')) out.push(word.slice(0, -1));
  if (word.length > 4 && word.endsWith('a')) out.push(`${word.slice(0, -1)}o`);
  return out;
}

/** Construye un índice rápido frase normalizada → entrada léxica (máx. 4 palabras). */
export function buildLexiconIndex(lexicon = []) {
  const map = new Map();
  let maxWords = 1;
  for (const entry of lexicon) {
    for (const phrase of entry.phrases ?? []) {
      const key = normalizePhrase(phrase);
      if (!key) continue;
      if (!map.has(key)) map.set(key, entry);
      const count = key.split(' ').length;
      if (count > maxWords) maxWords = Math.min(4, count);
    }
  }
  return { map, maxWords };
}

/**
 * Extrae segmentos de palabras con sus rangos exactos [start, end) en `src`.
 * Mantiene puntuación y espacios por separado para no perder el resaltado original.
 */
function scanWordSpans(src) {
  const spans = [];
  const re = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    spans.push({
      raw: m[0],
      norm: normalize(m[0]),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return spans;
}

/**
 * Traduce texto en español a una secuencia híbrida:
 * - Si `mode === 'fingerspell'`, delega a `tokenize` (solo alfabeto CAS).
 * - Si `mode === 'hybrid'` (por defecto), resuelve expresiones multipalabra y
 *   palabras individuales contra `lexicon`, y cae al deletreo CAS en las restantes.
 * - Si `glossOrder === true`, reordena marcadores temporales al inicio y omite
 *   artículos/conectores sin carga léxica en LSA.
 */
export function translateHybrid(text, { lexicon = [], vVariant = 1, mode = 'hybrid', glossOrder = false } = {}) {
  const src = String(text ?? '');
  if (!src) return [];
  if (mode === 'fingerspell' || !lexicon.length) {
    return tokenize(src, { vVariant });
  }

  const { map, maxWords } = buildLexiconIndex(lexicon);
  const spans = scanWordSpans(src);
  if (!spans.length) return tokenize(src, { vVariant });

  // Paso 1: identificar matches léxicos greedy (más largo primero, hasta maxWords).
  const chunks = [];
  let cursor = 0;
  let i = 0;

  while (i < spans.length) {
    // Emitir texto intermedio (espacios/puntuación) previo a la palabra i.
    if (spans[i].start > cursor) {
      chunks.push({ kind: 'gap', start: cursor, end: spans[i].start });
    }

    let matched = null;
    let matchedLen = 0;

    // Solo agrupar palabras contiguas separadas únicamente por espacios (no por signos fuertes).
    const maxK = Math.min(maxWords, spans.length - i);
    for (let k = maxK; k >= 1; k--) {
      let contiguous = true;
      for (let j = 0; j < k - 1; j++) {
        const between = src.slice(spans[i + j].end, spans[i + j + 1].start);
        if (!/^\s+$/.test(between)) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous) continue;

      const phrase = spans.slice(i, i + k).map((s) => s.norm).join(' ');
      if (map.has(phrase)) {
        matched = map.get(phrase);
        matchedLen = k;
        break;
      }
      if (k === 1) {
        for (const cand of lemmaCandidates(phrase)) {
          if (map.has(cand)) {
            matched = map.get(cand);
            matchedLen = 1;
            break;
          }
        }
        if (matched) break;
      }
    }

    if (matched) {
      const start = spans[i].start;
      const end = spans[i + matchedLen - 1].end;
      chunks.push({ kind: 'lexical', entry: matched, start, end });
      cursor = end;
      i += matchedLen;
    } else {
      chunks.push({ kind: 'word', span: spans[i], start: spans[i].start, end: spans[i].end });
      cursor = spans[i].end;
      i += 1;
    }
  }

  if (cursor < src.length) {
    chunks.push({ kind: 'gap', start: cursor, end: src.length });
  }

  // Paso 2: aplicar orden de glosa LSA si está activado.
  if (glossOrder) {
    const timeChunks = [];
    const bodyChunks = [];
    for (const c of chunks) {
      if (c.kind === 'gap') continue;
      if (c.kind === 'word' && STOP_WORDS_GLOSS.has(c.span.norm)) continue;
      if (c.kind === 'lexical' && TIME_GLOSSES.has(c.entry.gloss)) {
        timeChunks.push(c);
      } else {
        bodyChunks.push(c);
      }
    }
    const ordered = [...timeChunks, ...bodyChunks];
    const out = [];
    for (let idx = 0; idx < ordered.length; idx++) {
      const c = ordered[idx];
      if (idx > 0) out.push({ type: 'space', index: c.start, length: 0 });
      if (c.kind === 'lexical') {
        out.push({
          type: 'lexical',
          id: c.entry.id,
          gloss: c.entry.gloss,
          entry: c.entry,
          char: src.slice(c.start, c.end),
          index: c.start,
          length: c.end - c.start,
        });
      } else {
        const sub = tokenize(src.slice(c.start, c.end), { vVariant });
        for (const tok of sub) out.push({ ...tok, index: tok.index + c.start });
      }
    }
    return out;
  }

  // Paso 3: emitir secuencia en orden natural conservando índices exactos.
  const out = [];
  for (const c of chunks) {
    if (c.kind === 'lexical') {
      out.push({
        type: 'lexical',
        id: c.entry.id,
        gloss: c.entry.gloss,
        entry: c.entry,
        char: src.slice(c.start, c.end),
        index: c.start,
        length: c.end - c.start,
      });
    } else {
      const sub = tokenize(src.slice(c.start, c.end), { vVariant });
      for (const tok of sub) {
        const shifted = { ...tok, index: tok.index + c.start };
        if (shifted.type === 'space' && out[out.length - 1]?.type === 'space') {
          out[out.length - 1].length += shifted.length;
        } else {
          out.push(shifted);
        }
      }
    }
  }
  return out;
}

