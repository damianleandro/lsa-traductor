/**
 * Dictado por voz con la Web Speech API (es-AR), en modo continuo y con
 * resultados parciales para traducir mientras la persona habla.
 */
export function createSpeech({ onResult, onState, onError }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;

  const rec = new SR();
  rec.lang = 'es-AR';
  rec.continuous = true;
  rec.interimResults = true;

  let active = false;
  let finalText = '';

  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    onResult(finalText, interim);
  };
  rec.onerror = (e) => {
    const msg = {
      'not-allowed': 'Permiso de micrófono denegado.',
      'service-not-allowed': 'El navegador no permite el dictado en esta página.',
      'no-speech': 'No se detectó voz. Probá de nuevo.',
      'audio-capture': 'No se encontró un micrófono.',
      network: 'El dictado necesita conexión a internet.',
    }[e.error] ?? `Error de dictado: ${e.error}`;
    onError(msg);
  };
  rec.onend = () => {
    // Chrome corta la sesión tras silencios largos: reanudar si sigue activa.
    if (active) {
      try { rec.start(); } catch { active = false; onState(false); }
    } else onState(false);
  };

  return {
    start() {
      finalText = '';
      active = true;
      rec.start();
      onState(true);
    },
    stop() {
      active = false;
      rec.stop();
    },
    get active() { return active; },
  };
}
