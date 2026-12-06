/**
 * Reproductor de deletreo: recorre una secuencia de señas a una velocidad
 * dada (letras por segundo). Las pausas entre palabras duran 1,6× una letra.
 */
export class Player {
  constructor({ onStep, onState } = {}) {
    this.seq = [];
    this.index = -1;
    this.lps = 1.25;
    this.playing = false;
    this.timer = null;
    this.onStep = onStep ?? (() => {});
    this.onState = onState ?? (() => {});
  }

  setSequence(seq, { follow = true } = {}) {
    this.seq = seq;
    if (!seq.length) {
      this.pause();
      this.index = -1;
      this.onStep(null, -1);
      return;
    }
    if (this.playing) {
      // Seguir reproduciendo; si el índice quedó fuera de rango, ajustarlo.
      if (this.index >= seq.length) this.index = seq.length - 1;
      return;
    }
    // Modo "en vivo": mostrar la última seña escrita.
    if (follow) this.goTo(seq.length - 1);
    else this.goTo(Math.min(Math.max(this.index, 0), seq.length - 1));
  }

  setSpeed(lps) {
    this.lps = lps;
    if (this.playing) this.#schedule();
  }

  goTo(i) {
    if (!this.seq.length) return;
    this.index = Math.max(0, Math.min(i, this.seq.length - 1));
    this.onStep(this.seq[this.index], this.index);
  }

  play() {
    if (!this.seq.length) return;
    if (this.index >= this.seq.length - 1 || this.index < 0) this.index = -1;
    this.playing = true;
    this.onState(true);
    this.#advance();
  }

  pause() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.playing) {
      this.playing = false;
      this.onState(false);
    }
  }

  toggle() { this.playing ? this.pause() : this.play(); }
  next() { this.pause(); this.goTo(this.index + 1); }
  prev() { this.pause(); this.goTo(this.index - 1); }

  #advance() {
    if (!this.playing) return;
    if (this.index >= this.seq.length - 1) { this.pause(); return; }
    this.goTo(this.index + 1);
    this.#schedule();
  }

  #schedule() {
    clearTimeout(this.timer);
    const item = this.seq[this.index];
    const base = 1000 / this.lps;
    const ms = item?.type === 'pause' ? base * 1.6 : base;
    this.timer = setTimeout(() => this.#advance(), ms);
  }
}
