import { describe, it, expect } from 'vitest';
import { normalize, tokenize, translateHybrid, groupWords, playbackSequence, countSigns, countLexical } from './translate.js';
import { SIGNS } from '../data/alphabet.js';
import { getSeedLexicon, parseYouTubeId, validateEntry } from '../data/lexiconStore.js';

const keys = (text, opts) => tokenize(text, opts).filter((t) => t.type === 'sign').map((t) => t.key);

describe('normalize', () => {
  it('quita tildes y diéresis pero conserva la ñ', () => {
    expect(normalize('Árbol ÉXITO pingüino Ñandú')).toBe('arbol exito pinguino ñandu');
  });
});

describe('tokenize', () => {
  it('deletrea letras simples', () => {
    expect(keys('Hola')).toEqual(['h', 'o', 'l', 'a']);
  });
  it('usa la seña CH para el dígrafo (también en mayúsculas)', () => {
    expect(keys('chocolate')).toEqual(['ch', 'o', 'c', 'o', 'l', 'a', 't', 'e']);
    expect(keys('CHE')).toEqual(['ch', 'e']);
    expect(keys('Chile')[0]).toBe('ch');
  });
  it('deletrea LL y RR como letras dobles', () => {
    expect(keys('llave')).toEqual(['l', 'l', 'a', 'v1', 'e']);
    expect(keys('perro')).toEqual(['p', 'e', 'r', 'r', 'o']);
  });
  it('respeta la variante de V elegida', () => {
    expect(keys('vaca', { vVariant: 2 })).toEqual(['v2', 'a', 'c', 'a']);
  });
  it('mantiene la Ñ con su seña propia', () => {
    expect(keys('Ñandú')).toEqual(['ñ', 'a', 'n', 'd', 'u']);
  });
  it('devuelve números y signos como raw, sin seña', () => {
    const t = tokenize('¡Sí! 2026');
    expect(t.filter((x) => x.type === 'raw').map((x) => x.char)).toEqual(['¡', '!', '2', '0', '2', '6']);
    expect(countSigns(t)).toBe(2);
  });
  it('conserva índices del texto original (para resaltar)', () => {
    const src = 'Mañana chau';
    const t = tokenize(src);
    for (const tok of t) {
      if (tok.type !== 'space') expect(src.slice(tok.index, tok.index + tok.length)).toBe(tok.char);
    }
  });
  it('cada clave generada existe en el diccionario', () => {
    const all = keys('abcdefghijklmnñopqrstuvwxyz ch', {}).concat(keys('v', { vVariant: 2 }));
    for (const k of all) expect(SIGNS[k], k).toBeTruthy();
  });
});

describe('agrupación y reproducción', () => {
  it('agrupa por palabras ignorando espacios múltiples', () => {
    expect(groupWords(tokenize('  hola   mundo ')).length).toBe(2);
  });
  it('inserta una pausa entre palabras y ninguna al final', () => {
    const seq = playbackSequence(tokenize('hola che '));
    expect(seq.filter((s) => s.type === 'pause').length).toBe(1);
    expect(seq.at(-1).type).toBe('sign');
  });
});

describe('translateHybrid (motor léxico + fallback CAS)', () => {
  const lexicon = getSeedLexicon();

  it('reconoce expresiones multipalabra antes que palabras sueltas', () => {
    const tokens = translateHybrid('Buenos días Argentina, muchas gracias', { lexicon });
    const glosses = tokens.filter((t) => t.type === 'lexical').map((t) => t.gloss);
    expect(glosses).toEqual(['BUEN-DIA', 'ARGENTINA', 'MUCHAS-GRACIAS']);
    expect(countLexical(tokens)).toBe(3);
  });

  it('combina señas léxicas con fallback dactilológico para nombres propios', () => {
    const tokens = translateHybrid('Hola Valentina', { lexicon });
    expect(tokens[0].type).toBe('lexical');
    expect(tokens[0].gloss).toBe('HOLA');
    const spelled = tokens.filter((t) => t.type === 'sign').map((t) => t.key);
    expect(spelled).toEqual(['v1', 'a', 'l', 'e', 'n', 't', 'i', 'n', 'a']);
  });

  it('reordena marcadores temporales y omite conectores en modo Glosa LSA', () => {
    const tokens = translateHybrid('Quiero aprender la lengua de señas hoy', { lexicon, glossOrder: true });
    const glosses = tokens.filter((t) => t.type === 'lexical').map((t) => t.gloss);
    expect(glosses[0]).toBe('HOY');
    expect(glosses).toContain('QUERER');
    expect(glosses).toContain('APRENDER');
    expect(glosses).toContain('LSA');
    // "la" debe haberse omitido en modo glosa
    expect(tokens.some((t) => t.type === 'sign')).toBe(false);
  });

  it('conserva índices exactos del texto original en tokens léxicos y dactilológicos', () => {
    const src = 'Hola, buenos días Damían';
    const tokens = translateHybrid(src, { lexicon });
    for (const tok of tokens) {
      if (tok.type !== 'space') {
        expect(src.slice(tok.index, tok.index + tok.length)).toBe(tok.char);
      }
    }
  });
});

import { buildGitHubContributionUrl } from '../components/curator.js';

describe('lexiconStore y catálogo semilla (200+ señas)', () => {
  it('tiene 200+ entradas únicas sin frases duplicadas y con timestamps válidos', () => {
    const lex = getSeedLexicon();
    expect(lex.length).toBeGreaterThanOrEqual(200);
    const ids = new Set();
    const phrases = new Set();
    for (const item of lex) {
      expect(item.id).toBeTruthy();
      expect(ids.has(item.id), `ID duplicado: ${item.id}`).toBe(false);
      ids.add(item.id);
      expect(item.gloss).toBeTruthy();
      expect(item.phrases.length).toBeGreaterThan(0);
      for (const p of item.phrases) {
        const np = normalize(p).replace(/\s+/g, ' ').trim();
        expect(phrases.has(np), `Frase duplicada: ${np}`).toBe(false);
        phrases.add(np);
      }
      if (item.youtube) {
        expect(item.youtube.videoId).toMatch(/^[a-zA-Z0-9_-]{11}$/);
        expect(item.youtube.end).toBeGreaterThan(item.youtube.start);
      }
    }
  });

  it('traduce frases cotidianas argentinas con alta cobertura léxica', () => {
    const lex = getSeedLexicon();
    const tokens = translateHybrid('Hola mamá, mañana vamos a tomar mate en la plaza', { lexicon: lex, glossOrder: true });
    const glosses = tokens.filter((t) => t.type === 'lexical').map((t) => t.gloss);
    expect(glosses[0]).toBe('MAÑANA');
    expect(glosses).toContain('HOLA');
    expect(glosses).toContain('MAMA');
    expect(glosses).toContain('IR');
    expect(glosses).toContain('MATE');
    expect(glosses).toContain('PLAZA');
  });

  it('genera enlace prellenado de GitHub para aportes comunitarios', () => {
    const url = buildGitHubContributionUrl([{ id: 'mate-test', gloss: 'MATE', phrases: ['mate'] }]);
    expect(url).toContain('https://github.com/damianleandro/lsa-traductor/issues/new?');
    expect(url).toContain('MATE');
  });

  it('extrae videoId de URLs de YouTube en varios formatos', () => {
    expect(parseYouTubeId('https://www.youtube.com/watch?v=UoPHO68IWWA&t=10s')).toBe('UoPHO68IWWA');
    expect(parseYouTubeId('https://youtu.be/WuwGGAP-6JI')).toBe('WuwGGAP-6JI');
    expect(parseYouTubeId('https://www.youtube-nocookie.com/embed/IaN0F5Bm83c')).toBe('IaN0F5Bm83c');
    expect(parseYouTubeId('kf3MJAgn8I4')).toBe('kf3MJAgn8I4');
  });

  it('valida entradas del curador y rechaza rangos invertidos', () => {
    const ok = validateEntry({ phrases: 'mate, tomar mate', videoId: 'UoPHO68IWWA', start: 5, end: 8 });
    expect(ok.gloss).toBe('MATE');
    expect(ok.youtube.start).toBe(5);
    expect(() => validateEntry({ phrases: 'mate', videoId: 'UoPHO68IWWA', start: 10, end: 5 })).toThrow();
  });
});

import { VIDEOS } from '../data/videos.js';
import {
  getTranscriptForVideo,
  parseSubtitleFile,
  findActiveCue,
  buildVideoDatasetEntry,
} from '../data/videoTranscripts.js';

describe('dataset de videos y traducción simultánea LSA', () => {
  const lexicon = getSeedLexicon();

  it('todos los videos de referencia tienen subtítulos temporizados asociados', () => {
    for (const v of VIDEOS) {
      const cues = getTranscriptForVideo(v.id);
      expect(cues.length, v.id).toBeGreaterThan(0);
      for (const c of cues) {
        expect(c.end).toBeGreaterThan(c.start);
        expect(c.text.length).toBeGreaterThan(0);
      }
    }
  });

  it('parsea subtítulos en formato WebVTT (.vtt) y SubRip (.srt)', () => {
    const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nHola Argentina\n\n00:00:04.000 --> 00:00:06.200\nMuchas gracias`;
    const srt = `1\n00:00:02,500 --> 00:00:05,000\nBuenos días\n`;
    expect(parseSubtitleFile(vtt)).toEqual([
      { start: 1, end: 3.5, text: 'Hola Argentina' },
      { start: 4, end: 6.2, text: 'Muchas gracias' },
    ]);
    expect(parseSubtitleFile(srt)).toEqual([
      { start: 2.5, end: 5, text: 'Buenos días' },
    ]);
  });

  it('encuentra el cue activo para un timestamp y enriquece el dataset con glosas LSA', () => {
    const cues = getTranscriptForVideo('8HbclMBr9xY');
    const active = findActiveCue(cues, 2.0);
    expect(active?.index).toBe(0);
    const ds = buildVideoDatasetEntry(VIDEOS[2], cues, lexicon);
    expect(ds.schema).toBe('lsa-video-dataset-v1');
    expect(ds.stats.uniqueGlosses).toBeGreaterThan(3);
    expect(ds.cues[0].glosses).toContain('BUEN-DIA');
  });
});

import {
  extractFingerCurls,
  normalizeLandmarks,
  retargetPoseFrame,
  interpolatePoseFrames,
  summarizeCaptureQuality,
} from './poseRetarget.js';

describe('poseRetarget (cámara docente → humanoide 3D)', () => {
  it('normaliza landmarks respecto al centro y ancho de hombros y extrae flexión de dedos', () => {
    const poseLm = Array.from({ length: 17 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    poseLm[0] = { x: 0.5, y: 0.25, z: -0.1 };  // nariz
    poseLm[11] = { x: 0.65, y: 0.5, z: 0 };    // hombro izq
    poseLm[12] = { x: 0.35, y: 0.5, z: 0 };    // hombro der
    poseLm[14] = { x: 0.28, y: 0.72, z: -0.1 }; // codo der
    poseLm[16] = { x: 0.32, y: 0.42, z: -0.2 }; // muñeca der

    const openHand = Array.from({ length: 21 }, (_, i) => ({ x: 0.3, y: 0.5 - i * 0.01, z: 0 }));
    openHand[0] = { x: 0.3, y: 0.5, z: 0 };
    openHand[4] = { x: 0.2, y: 0.42, z: 0 };
    openHand[5] = { x: 0.28, y: 0.42, z: 0 };
    openHand[8] = { x: 0.28, y: 0.32, z: 0 };
    openHand[9] = { x: 0.3, y: 0.41, z: 0 };
    openHand[12] = { x: 0.3, y: 0.3, z: 0 };
    openHand[13] = { x: 0.32, y: 0.42, z: 0 };
    openHand[16] = { x: 0.32, y: 0.32, z: 0 };
    openHand[17] = { x: 0.35, y: 0.43, z: 0 };
    openHand[20] = { x: 0.35, y: 0.35, z: 0 };

    const curls = extractFingerCurls(openHand);
    expect(curls).toHaveLength(5);
    expect(curls[1]).toBeLessThan(0.5); // índice extendido

    const frame = normalizeLandmarks(poseLm, openHand, null);
    expect(frame.rs[0]).toBeCloseTo(-0.5, 2);
    expect(frame.ls[0]).toBeCloseTo(0.5, 2);
    expect(frame.rFingers).toHaveLength(5);

    const retargeted = retargetPoseFrame(frame);
    expect(retargeted.rShoulder).toHaveLength(3);
    expect(retargeted.rElbow).toHaveLength(3);
    expect(retargeted.rFingers).toHaveLength(5);
  });

  it('interpola cuadros suavemente y evalúa calidad de captura', () => {
    const f0 = { rs: [-0.5, 0, 0], re: [-0.6, 0.5, 0], rw: [-0.4, 0.2, -0.2], ls: [0.5, 0, 0], le: [0.6, 0.5, 0], lw: [0.4, 0.2, -0.2], rFingers: [0.1, 0.1, 0.1, 0.1, 0.1] };
    const f1 = { rs: [-0.5, 0, 0], re: [-0.6, 0.3, -0.1], rw: [-0.3, -0.2, -0.3], ls: [0.5, 0, 0], le: [0.6, 0.5, 0], lw: [0.4, 0.2, -0.2], rFingers: [0.8, 1.2, 1.2, 1.2, 1.2] };
    const mid = interpolatePoseFrames([f0, f1], 0.5);
    expect(mid.rFingers[1]).toBeGreaterThan(0.5);
    expect(mid.rFingers[1]).toBeLessThan(0.8);

    const shortQ = summarizeCaptureQuality([f0, f1]);
    expect(shortQ.ok).toBe(false);

    const goodQ = summarizeCaptureQuality(Array.from({ length: 15 }, (_, i) => (i % 2 === 0 ? f0 : f1)));
    expect(goodQ.ok).toBe(true);
    expect(goodQ.handRatio).toBe(100);
  });

  it('persiste poseFrames y teacherName en entradas enseñadas con cámara', () => {
    const entry = validateEntry({
      phrases: 'hola cordoba',
      teacherName: 'Sofía',
      region: 'AR-Córdoba',
      poseFrames: [{ rw: [-0.3, -0.1, -0.2] }],
      verified: true,
    });
    expect(entry.teacherName).toBe('Sofía');
    expect(entry.avatar.poseFrames).toHaveLength(1);
    expect(entry.verified).toBe(true);
  });
});
