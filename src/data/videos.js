/**
 * Videos de referencia con interpretación en LSA.
 * Fuentes: canales oficiales de la TV abierta pública (Canal Siete / TV Pública),
 * Diputados TV, CNSordos y material del Alfabeto Manual CAS 2022.
 * Todos verificados como insertables (playable_in_embed = true) con yt-dlp.
 *
 * Nota: estos videos se muestran como contexto. No se usan para la traducción,
 * porque no se pueden descargar desde YouTube y porque la interpretación en
 * noticieros usa señas léxicas, no deletreo letra por letra.
 */
const THUMBS = import.meta.glob('../assets/thumbs/*.webp', { eager: true, query: '?inline', import: 'default' });
export const thumbFor = (id) => THUMBS[`../assets/thumbs/${id}.webp`];

export const VIDEOS = [
  {
    id: 'kf3MJAgn8I4',
    title: 'Alfabeto Manual Argentino de la CAS (2022)',
    channel: 'Noti Sor · Dpto. LSA-CAS',
    tag: 'Alfabeto oficial',
    duration: '1:35',
  },
  {
    id: 'WuwGGAP-6JI',
    title: 'Primer Debate Presidencial 2023 en LSA',
    channel: 'Canal Siete · TV Pública',
    tag: 'TV abierta · en vivo',
    duration: '1:48:15',
  },
  {
    id: '8HbclMBr9xY',
    title: 'Día Nacional de las Personas Sordas · El Noti del Mediodía',
    channel: 'Canal Siete Noticias · TV Pública',
    tag: 'Noticiero',
    duration: '0:45',
  },
  {
    id: 'DbEAdyeKld4',
    title: 'Día Nacional de las Personas Sordas · El Noti Central',
    channel: 'Canal Siete Noticias · TV Pública',
    tag: 'Noticiero',
    duration: '0:28',
  },
  {
    id: 'IaN0F5Bm83c',
    title: 'Resumen de noticias con intérprete de LSA',
    channel: 'Diputados TV',
    tag: 'Noticiero',
    duration: '9:21',
  },
  {
    id: 'UoPHO68IWWA',
    title: 'Noticias en Lengua de Señas Argentina · resumen semanal',
    channel: 'CNSordos Argentina',
    tag: 'Noticiero en LSA',
    duration: '26:52',
  },
];
