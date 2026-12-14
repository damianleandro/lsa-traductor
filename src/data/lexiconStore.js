/**
 * Almacén de la base de datos léxica LSA.
 * Combina el catálogo semilla (lexicon.json) con señas curadas localmente
 * por el usuario en IndexedDB (con fallback a memoria/localStorage).
 */
import SEED_LEXICON from './lexicon.json';

const DB_NAME = 'lsa-traductor-db';
const DB_VERSION = 1;
const STORE_NAME = 'custom_signs';
const FALLBACK_KEY = 'lsa-traductor-custom-signs-v1';

/** Extrae el videoId de una URL de YouTube o devuelve el ID si ya lo es. */
export function parseYouTubeId(input) {
  const s = String(input ?? '').trim();
  if (!s) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const url = new URL(s.startsWith('http') ? s : `https://${s}`);
    if (url.hostname.includes('youtu.be')) {
      const id = url.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : '';
    }
    const v = url.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const parts = url.pathname.split('/').filter(Boolean);
    const embedIdx = parts.findIndex((p) => p === 'embed' || p === 'shorts' || p === 'live');
    if (embedIdx >= 0 && /^[a-zA-Z0-9_-]{11}$/.test(parts[embedIdx + 1] ?? '')) {
      return parts[embedIdx + 1];
    }
  } catch {
    return '';
  }
  return '';
}

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readCustomRaw() {
  const db = await openDb();
  if (db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(FALLBACK_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function writeCustomEntry(entry) {
  const db = await openDb();
  if (db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve(entry);
      tx.onerror = () => reject(tx.error);
    });
  }
  if (typeof localStorage !== 'undefined') {
    const list = await readCustomRaw();
    const next = list.filter((e) => e.id !== entry.id).concat(entry);
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(next));
  }
  return entry;
}

async function removeCustomEntry(id) {
  const db = await openDb();
  if (db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  if (typeof localStorage !== 'undefined') {
    const list = await readCustomRaw();
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(list.filter((e) => e.id !== id)));
  }
}

export function getSeedLexicon() {
  return SEED_LEXICON;
}

export function validateEntry(raw) {
  const phrases = Array.isArray(raw?.phrases)
    ? raw.phrases.map((p) => String(p).trim()).filter(Boolean)
    : String(raw?.phrases ?? '')
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);

  if (!phrases.length) throw new Error('Ingresá al menos una palabra o expresión.');

  const gloss = String(raw?.gloss ?? phrases[0])
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-');

  const id = String(raw?.id ?? '')
    .trim() || `${gloss.toLowerCase().replace(/[^a-z0-9ñ-]+/g, '-')}-${Date.now().toString(36)}`;

  const videoId = parseYouTubeId(raw?.youtube?.videoId ?? raw?.videoId ?? raw?.videoUrl ?? '');
  const start = Number(raw?.youtube?.start ?? raw?.start ?? 0);
  const end = Number(raw?.youtube?.end ?? raw?.end ?? 0);

  if (videoId && !(Number.isFinite(start) && Number.isFinite(end) && end > start)) {
    throw new Error('El tiempo de fin debe ser mayor al tiempo de inicio.');
  }

  return {
    id,
    gloss,
    phrases,
    category: String(raw?.category ?? 'comunidad').trim() || 'comunidad',
    region: String(raw?.region ?? 'AR').trim() || 'AR',
    youtube: videoId
      ? {
          videoId,
          start: Math.max(0, Math.round(start * 10) / 10),
          end: Math.round(end * 10) / 10,
          channel: String(raw?.youtube?.channel ?? raw?.channel ?? 'Aporte comunitario').trim(),
          title: String(raw?.youtube?.title ?? raw?.title ?? gloss).trim(),
          license: 'youtube-embed',
        }
      : null,
    avatar: {
      preset: String(raw?.avatar?.preset ?? raw?.preset ?? 'sign_rotate'),
      face: String(raw?.avatar?.face ?? raw?.face ?? 'neutral'),
      duration: Number(raw?.avatar?.duration ?? raw?.duration ?? 1.5),
      poseFrames: Array.isArray(raw?.avatar?.poseFrames)
        ? raw.avatar.poseFrames
        : (Array.isArray(raw?.poseFrames) ? raw.poseFrames : undefined),
    },
    verified: Boolean(raw?.verified),
    status: raw?.verified ? 'verified' : 'draft',
    teacherName: raw?.teacherName ? String(raw.teacherName).trim() : undefined,
    custom: true,
    notes: String(raw?.notes ?? '').trim(),
  };
}

export async function loadLexicon() {
  const custom = await readCustomRaw();
  const byId = new Map();
  for (const item of SEED_LEXICON) byId.set(item.id, { ...item, custom: false });
  for (const item of custom) byId.set(item.id, { ...item, custom: true });
  return [...byId.values()];
}

export async function saveCustomSign(raw) {
  const entry = validateEntry(raw);
  await writeCustomEntry(entry);
  return entry;
}

export async function deleteCustomSign(id) {
  await removeCustomEntry(id);
}

export async function exportLexiconJson({ onlyCustom = false } = {}) {
  const list = onlyCustom ? await readCustomRaw() : await loadLexicon();
  return JSON.stringify(list, null, 2);
}

export async function importLexiconJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!Array.isArray(parsed)) throw new Error('El JSON debe contener una lista de señas.');
  const saved = [];
  for (const item of parsed) {
    const entry = validateEntry(item);
    await writeCustomEntry(entry);
    saved.push(entry);
  }
  return saved;
}
