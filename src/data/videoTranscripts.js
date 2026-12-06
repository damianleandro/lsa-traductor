/**
 * Dataset de transcripciones temporizadas asociadas a los videos de referencia LSA
 * + utilidades para parsear subtítulos WebVTT (.vtt) y SubRip (.srt) y vincular
 * cada tramo de video con sus glosas y señas léxicas en LSA.
 */
import { translateHybrid } from '../lib/translate.js';

/**
 * Segmentos de muestra temporizados (en segundos) asociados a cada video de VIDEOS.
 * Sirven como modelo de pruebas del dataset y alimentan la traducción simultánea LSA.
 */
export const VIDEO_TRANSCRIPTS = {
  kf3MJAgn8I4: [
    { start: 0.0, end: 4.5, text: 'Hola, bienvenidos al Alfabeto Manual Argentino' },
    { start: 4.5, end: 9.0, text: 'Mi nombre y señas para aprender lengua de señas' },
    { start: 9.0, end: 14.5, text: 'Hoy vamos a aprender cada letra paso a paso' },
    { start: 14.5, end: 21.0, text: 'La comunidad sorda de Argentina comparte esta guía' },
    { start: 21.0, end: 28.0, text: 'Muchas gracias por ver y practicar en casa' },
  ],
  '8HbclMBr9xY': [
    { start: 0.0, end: 4.8, text: 'Buenos días Argentina, hoy es el Día Nacional de las Personas Sordas' },
    { start: 4.8, end: 10.0, text: 'La lengua de señas argentina es un derecho de toda la comunidad' },
    { start: 10.0, end: 16.0, text: 'Nosotros celebramos junto a familias, amigos y escuelas' },
    { start: 16.0, end: 24.0, text: 'La comunidad sorda trabaja por el acceso a la información y noticias' },
    { start: 24.0, end: 32.0, text: 'Queremos entender y aprender juntos todos los días' },
    { start: 32.0, end: 44.0, text: 'Muchas gracias a cada intérprete por su trabajo hoy' },
  ],
  DbEAdyeKld4: [
    { start: 0.0, end: 4.5, text: 'Buenas noches Argentina, noticias sobre las personas sordas' },
    { start: 4.5, end: 10.5, text: 'Hoy celebramos el derecho a la lengua de señas en todo el país' },
    { start: 10.5, end: 18.0, text: 'La comunidad y las familias comparten este día con alegría' },
    { start: 18.0, end: 27.5, text: 'Muchas gracias por acompañar este resumen de noticias' },
  ],
  IaN0F5Bm83c: [
    { start: 0.0, end: 6.0, text: 'Buenas tardes, comienza el resumen de noticias con intérprete de LSA' },
    { start: 6.0, end: 14.0, text: 'Hoy se debaten leyes y derechos para la comunidad en Argentina' },
    { start: 14.0, end: 24.0, text: 'Proyectos sobre educación, escuela, salud y trabajo para todos' },
    { start: 24.0, end: 38.0, text: 'También se analiza la ayuda en emergencias y hospitales del país' },
    { start: 38.0, end: 52.0, text: 'Por favor, compartí esta información con tu familia y amigos' },
    { start: 52.0, end: 70.0, text: 'Perdón si hubo demoras, ahora continuamos con las noticias de hoy' },
    { start: 70.0, end: 90.0, text: 'Muchas gracias por ver el resumen en lengua de señas argentina' },
  ],
  UoPHO68IWWA: [
    { start: 0.0, end: 7.0, text: 'Hola, bienvenidos al resumen semanal de noticias en lengua de señas' },
    { start: 7.0, end: 14.0, text: '¿Cómo estás? Hoy traemos información importante de Argentina' },
    { start: 14.0, end: 22.0, text: 'Bien, comenzamos con novedades de la comunidad sorda del país' },
    { start: 22.0, end: 34.0, text: 'Hoy y mañana habrá actividades en escuelas y casas culturales' },
    { start: 34.0, end: 48.0, text: 'Amigos y familias pueden venir a participar y aprender juntos' },
    { start: 48.0, end: 65.0, text: 'Queremos entender cada pregunta y ayudar a toda la comunidad' },
    { start: 65.0, end: 85.0, text: 'Ayer se presentaron nuevos proyectos de derechos y trabajo' },
    { start: 85.0, end: 115.0, text: 'Muchas gracias por mirar CNSordos Argentina, nos vemos mañana' },
  ],
  'WuwGGAP-6JI': [
    { start: 0.0, end: 10.0, text: 'Buenas noches Argentina, comienza el Primer Debate Presidencial en LSA' },
    { start: 10.0, end: 25.0, text: 'Hoy escuchamos las propuestas sobre educación, trabajo y salud' },
    { start: 25.0, end: 45.0, text: 'Cada pregunta busca respuestas claras para las familias del país' },
    { start: 118.0, end: 132.0, text: 'Argentina necesita derechos, escuelas y hospitales para toda la comunidad' },
    { start: 180.0, end: 196.0, text: 'Muchas gracias por el tiempo, yo quiero explicar nuestra propuesta' },
    { start: 196.0, end: 215.0, text: 'Vos y nosotros podemos trabajar juntos por el futuro del país' },
  ],
};

/** Convierte un timestamp VTT/SRT ("00:01:23.450" o "01:23,450") a segundos. */
export function parseTimestamp(raw) {
  const clean = String(raw ?? '').trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return NaN;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? NaN;
}

/** Parsea archivos WebVTT (.vtt) o SubRip (.srt) a una lista de cues [{ start, end, text }]. */
export function parseSubtitleFile(content) {
  const text = String(content ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length || lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;
    const [rawStart, rawEnd] = lines[arrowIdx].split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const start = parseTimestamp(rawStart);
    const end = parseTimestamp(rawEnd);
    const cueText = lines
      .slice(arrowIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && cueText) {
      cues.push({ start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10, text: cueText });
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** Devuelve el cue activo para un instante `timeSec` dado (o null si no hay ninguno). */
export function findActiveCue(cues, timeSec) {
  if (!Array.isArray(cues) || !cues.length || !Number.isFinite(timeSec)) return null;
  for (let i = 0; i < cues.length; i++) {
    if (timeSec >= cues[i].start && timeSec < cues[i].end) {
      return { index: i, cue: cues[i] };
    }
  }
  return null;
}

/**
 * Enriquece un video y sus subtítulos temporizados con el mapeo automático
 * de glosas LSA y señas léxicas detectadas, listo para inspección o exportación
 * como parte del dataset de pruebas/entrenamiento.
 */
export function buildVideoDatasetEntry(video, cues, lexicon = []) {
  const enrichedCues = (cues ?? []).map((cue) => {
    const tokens = translateHybrid(cue.text, { lexicon, mode: 'hybrid', glossOrder: true });
    const lexical = tokens.filter((t) => t.type === 'lexical');
    const glosses = lexical.map((t) => t.gloss);
    const lexicalIds = [...new Set(lexical.map((t) => t.id))];
    const totalWords = cue.text.trim().split(/\s+/).filter(Boolean).length || 1;
    const coverage = Math.min(1, Math.round((lexical.length / totalWords) * 100) / 100);
    return {
      ...cue,
      glosses,
      lexicalIds,
      coverage,
    };
  });

  const allGlosses = [...new Set(enrichedCues.flatMap((c) => c.glosses))];
  return {
    schema: 'lsa-video-dataset-v1',
    video: {
      id: video.id,
      title: video.title,
      channel: video.channel,
      duration: video.duration ?? null,
    },
    stats: {
      cuesCount: enrichedCues.length,
      uniqueGlosses: allGlosses.length,
      glosses: allGlosses,
    },
    cues: enrichedCues,
  };
}

export function getTranscriptForVideo(videoId) {
  return VIDEO_TRANSCRIPTS[videoId] ?? [];
}
