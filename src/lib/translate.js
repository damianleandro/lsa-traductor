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
 * Agrupa tokens en palabras (para la vista "tira de señas").
 * Los espacios separan palabras y no generan grupo propio.
 */
export function groupWords(tokens) {
  const words = [];
  let cur = [];
  for (const t of tokens) {
    if (t.type === 'space') {
      if (cur.length) words.push(cur);
      cur = [];
    } else cur.push(t);
  }
  if (cur.length) words.push(cur);
  return words;
}

/** Secuencia "reproducible": solo señas y caracteres, con pausas entre palabras. */
export function playbackSequence(tokens) {
  const seq = [];
  for (const t of tokens) {
    if (t.type === 'space') {
      if (seq.length && seq[seq.length - 1].type !== 'pause') seq.push({ type: 'pause', index: t.index, length: t.length });
    } else seq.push(t);
  }
  while (seq.length && seq[seq.length - 1].type === 'pause') seq.pop();
  return seq;
}

export function countSigns(tokens) {
  return tokens.reduce((n, t) => n + (t.type === 'sign' ? 1 : 0), 0);
}
