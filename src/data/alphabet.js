/**
 * Diccionario del Alfabeto Manual Argentino (CAS – Dpto. de LSA, 2022).
 * Imágenes recortadas de la lámina oficial con scripts/extract_signs.py.
 *
 * `motion`: la seña incluye movimiento (flecha o trayectoria en la lámina).
 * `place`:  la seña se articula en contacto o cerca del rostro / cuerpo.
 *
 * Las imágenes se incrustan en el bundle (data URI vía `?inline`) para que la
 * app funcione aunque un proxy o una vista previa bloquee las peticiones de
 * imágenes sueltas.
 */
const FILES = import.meta.glob('../assets/signs/*.webp', { eager: true, query: '?inline', import: 'default' });
const img = (id) => FILES[`../assets/signs/${id}.webp`];
export const SIGN_V_BOTH = img('v');

export const SIGNS = {
  a: { label: 'A', img: img('a') },
  b: { label: 'B', img: img('b') },
  c: { label: 'C', img: img('c') },
  ch: { label: 'CH', img: img('ch'), motion: true },
  d: { label: 'D', img: img('d') },
  e: { label: 'E', img: img('e'), place: 'ojo' },
  f: { label: 'F', img: img('f'), place: 'pecho' },
  g: { label: 'G', img: img('g'), place: 'mejilla' },
  h: { label: 'H', img: img('h'), motion: true, place: 'rostro' },
  i: { label: 'I', img: img('i'), place: 'mentón' },
  j: { label: 'J', img: img('j'), motion: true, place: 'cuello' },
  k: { label: 'K', img: img('k') },
  l: { label: 'L', img: img('l') },
  m: { label: 'M', img: img('m') },
  n: { label: 'N', img: img('n') },
  ñ: { label: 'Ñ', img: img('n_tilde'), motion: true },
  o: { label: 'O', img: img('o') },
  p: { label: 'P', img: img('p') },
  q: { label: 'Q', img: img('q') },
  r: { label: 'R', img: img('r') },
  s: { label: 'S', img: img('s'), place: 'mentón' },
  t: { label: 'T', img: img('t'), place: 'labios' },
  u: { label: 'U', img: img('u') },
  v1: { label: 'V', img: img('v1'), variant: 1 },
  v2: { label: 'V', img: img('v2'), variant: 2, place: 'mentón' },
  w: { label: 'W', img: img('w') },
  x: { label: 'X', img: img('x') },
  y: { label: 'Y', img: img('y'), place: 'nariz' },
  z: { label: 'Z', img: img('z'), motion: true },
};

/** Orden oficial de la lámina (para la grilla de referencia). */
export const ALPHABET_ORDER = [
  'a', 'b', 'c', 'ch', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm',
  'n', 'ñ', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
];

/** Lámina oficial completa: se carga bajo demanda al abrir su diálogo. */
export const loadFullChart = () => import('../assets/cas-alfabeto.webp?inline').then((m) => m.default);
