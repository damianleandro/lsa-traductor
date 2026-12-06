/**
 * Reproductor dinámico de segmentos de YouTube (IFrame Player API).
 * Reproduce tramos exactos [start, end] sobre youtube-nocookie.com
 * sin descargar ni re-alojar videos de terceros.
 */

let apiPromise = null;

function loadYouTubeApi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    tag.onerror = () => reject(new Error('No se pudo cargar la API de YouTube'));
    document.head.appendChild(tag);
  });
  return apiPromise;
}

export class YouTubeSegmentPlayer {
  constructor(mountEl, { onSegmentEnd, onError } = {}) {
    this.mountEl = mountEl;
    this.onSegmentEnd = onSegmentEnd ?? (() => {});
    this.onError = onError ?? (() => {});
    this.player = null;
    this.ready = false;
    this.current = null;
    this.pollTimer = null;
    this.rate = 1;
    this.loop = false;
  }

  async #ensurePlayer(videoId, start, end) {
    if (this.player && this.ready) return this.player;
    const YT = await loadYouTubeApi();
    this.mountEl.innerHTML = '';
    const slot = document.createElement('div');
    slot.className = 'yt-slot';
    this.mountEl.appendChild(slot);

    return new Promise((resolve) => {
      this.player = new YT.Player(slot, {
        host: 'https://www.youtube-nocookie.com',
        videoId,
        playerVars: {
          autoplay: 1,
          controls: 1,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          start: Math.floor(start),
          end: Math.ceil(end),
          cc_lang_pref: 'es',
        },
        events: {
          onReady: (ev) => {
            this.ready = true;
            try { ev.target.setPlaybackRate(this.rate); } catch {}
            resolve(ev.target);
          },
          onStateChange: (ev) => {
            if (ev.data === YT.PlayerState.ENDED && this.current) {
              this.#handleEnd();
            }
          },
          onError: () => {
            this.onError('No se pudo reproducir este video embebido de YouTube.');
          },
        },
      });
    });
  }

  #stopPoll() {
    clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  #handleEnd() {
    if (!this.current) return;
    if (this.loop) {
      try {
        this.player?.seekTo(this.current.start, true);
        this.player?.playVideo();
      } catch {}
      return;
    }
    this.#stopPoll();
    const ended = this.current;
    this.current = null;
    this.onSegmentEnd(ended);
  }

  setRate(rate) {
    // YouTube acepta tasas discretas habituales (0.5, 0.75, 1, 1.25, 1.5).
    const allowed = [0.5, 0.75, 1, 1.25, 1.5];
    this.rate = allowed.reduce((best, r) => (Math.abs(r - rate) < Math.abs(best - rate) ? r : best), 1);
    if (this.player && this.ready) {
      try { this.player.setPlaybackRate(this.rate); } catch {}
    }
  }

  setLoop(loop) {
    this.loop = Boolean(loop);
  }

  async playSegment({ videoId, start, end }, { autoplay = true } = {}) {
    this.#stopPoll();
    this.current = { videoId, start, end };
    try {
      const player = await this.#ensurePlayer(videoId, start, end);
      try { player.setPlaybackRate(this.rate); } catch {}
      if (autoplay) {
        player.loadVideoById({ videoId, startSeconds: start, endSeconds: end });
      } else {
        player.cueVideoById({ videoId, startSeconds: start, endSeconds: end });
      }
      if (autoplay) {
        this.pollTimer = setInterval(() => {
          if (!this.player || !this.current) return;
          try {
            const t = this.player.getCurrentTime?.();
            if (typeof t === 'number' && t >= this.current.end - 0.08) {
              this.#handleEnd();
            }
          } catch {}
        }, 120);
      }
    } catch (err) {
      this.onError(String(err?.message ?? err));
    }
  }

  pause() {
    this.#stopPoll();
    try { this.player?.pauseVideo?.(); } catch {}
  }

  stop() {
    this.#stopPoll();
    this.current = null;
    try { this.player?.stopVideo?.(); } catch {}
  }
}
