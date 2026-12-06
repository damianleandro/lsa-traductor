import { describe, it, expect } from 'vitest';
import { normalize, tokenize, groupWords, playbackSequence, countSigns } from './translate.js';
import { SIGNS } from '../data/alphabet.js';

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
