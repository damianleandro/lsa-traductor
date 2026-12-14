/**
 * Capturador de cámara y tracking corporal/manual/facial en el navegador.
 * - Abre la cámara frontal del dispositivo con getUserMedia (100 % local).
 * - Carga MediaPipe Tasks Vision bajo demanda desde CDN:
 *     1) PoseLandmarker (hombros, codos, muñecas, caderas/torso)
 *     2) HandLandmarker (21 puntos por mano: 5 dedos + orientación de palma)
 *     3) FaceLandmarker (expresión facial: cejas, boca, sonrisa, parpadeo + orientación de cabeza)
 * - Extrae únicamente coordenadas y ángulos anónimos (nunca guarda video ni rostros).
 * - Dibuja el esqueleto completo sobre un <canvas> superpuesto para feedback inmediato.
 */
import { assignHands, normalizeLandmarks, smoothFrame } from '../lib/poseRetarget.js';

const VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18';
const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
];

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

// Índices clave del Face Mesh (cejas, ojos, contorno boca) para dibujar feedback liviano
const FACE_KEY_INDICES = [10, 152, 234, 454, 70, 105, 107, 300, 334, 336, 61, 291, 13, 14];

let visionBundlePromise = null;
async function loadMediaPipeVision() {
  if (visionBundlePromise) return visionBundlePromise;
  visionBundlePromise = (async () => {
    const mod = await import(/* @vite-ignore */ `${VISION_CDN}/vision_bundle.mjs`);
    const fileset = await mod.FilesetResolver.forVisionTasks(`${VISION_CDN}/wasm`);
    const poseLandmarker = await mod.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
    const handLandmarker = await mod.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: HAND_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: 2,
    });
    // FaceLandmarker es opcional: si falla en un equipo de bajos recursos, pose+manos siguen andando
    let faceLandmarker = null;
    try {
      faceLandmarker = await mod.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
      });
    } catch {
      faceLandmarker = null;
    }
    return { poseLandmarker, handLandmarker, faceLandmarker };
  })().catch((err) => {
    visionBundlePromise = null;
    throw err;
  });
  return visionBundlePromise;
}

/**
 * Genera una secuencia de demostración biomecánicamente válida (brazos, codos, muñecas,
 * 5 dedos, torso y rostro) para verificar el funcionamiento del humanoide sin cámara
 * o como respaldo asistido.
 */
export function buildDemoSignFrames(count = 24) {
  const frames = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const s = Math.sin(t * Math.PI);
    const w = Math.sin(t * Math.PI * 2);
    const curl = 0.08 + 0.75 * Math.max(0, Math.sin(t * Math.PI * 2 - 0.5));
    frames.push({
      rs: [-0.5, 0, 0],
      re: [-0.72 - 0.08 * s, 0.42 - 0.35 * s, -0.18 - 0.12 * s],
      rw: [-0.42 + 0.28 * w, -0.18 - 0.25 * s, -0.45 - 0.1 * s],
      rv: 0.99,
      ls: [0.5, 0, 0],
      le: [0.68, 0.52 - 0.18 * s, -0.12],
      lw: [0.42, 0.18 - 0.12 * s, -0.35],
      lv: 0.99,
      torso: [0.06 * s, 0.2 * w, 0.08 * s],
      head: [0.08 * s, -0.12 * w, 0.06 * s],
      rFingers: [0.15 + curl * 0.4, 0.08 + curl, 0.08 + curl, 0.12 + curl, 0.16 + curl],
      rSpread: 0.65 * (1 - curl * 0.6),
      rhDir: [0.25 * w, -0.92, -0.25],
      rhLat: [-0.95, -0.2, 0.1],
      lFingers: [0.2, 0.15, 0.15, 0.2, 0.25],
      lSpread: 0.3,
      lhDir: [0, -0.7, -0.7],
      lhLat: [0.95, 0, 0.1],
      fx: {
        brow: Math.round(0.7 * s * 100) / 100,
        frown: 0,
        jaw: Math.round(0.25 * s * 100) / 100,
        smile: Math.round(0.65 * s * 100) / 100,
        blinkL: 0,
        blinkR: 0,
        pucker: 0,
        puff: 0,
      },
      face: s > 0.55 ? 'question' : 'smile',
    });
  }
  return frames;
}

/** Presets de recorte normalizado [x, y, w, h] para aislar al intérprete en pantalla/pestaña. */
export const CROP_PRESETS = {
  full: { label: 'Todo el video', x: 0, y: 0, w: 1, h: 1 },
  center: { label: 'Centro', x: 0.2, y: 0.1, w: 0.6, h: 0.85 },
  rightPip: { label: 'Intérprete derecha (PiP)', x: 0.55, y: 0.25, w: 0.45, h: 0.75 },
  leftPip: { label: 'Intérprete izquierda (PiP)', x: 0, y: 0.25, w: 0.45, h: 0.75 },
};

export class CameraPoseTracker {
  constructor(videoEl, canvasEl, { onFrame, onStatus } = {}) {
    this.video = videoEl;
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.onFrame = onFrame ?? (() => {});
    this.onStatus = onStatus ?? (() => {});

    this.stream = null;
    this.sourceMode = null; // 'camera' | 'screen'
    this.crop = CROP_PRESETS.full;
    this.cropCanvas = null;
    this.cropCtx = null;
    this.active = false;
    this.recording = false;
    this.recordedFrames = [];
    this.recordStartedAt = 0;
    this.lastSampleAt = 0;
    this.lastSmoothed = null;
    this.raf = null;
    this.models = null;
    this.modelsFailed = false;
  }

  setCrop(presetKey) {
    this.crop = CROP_PRESETS[presetKey] ?? CROP_PRESETS.full;
  }

  async start() {
    if (this.active && this.sourceMode === 'camera') return true;
    if (this.active) this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      this.onStatus('Tu navegador no permite acceso a la cámara (usá HTTPS o localhost).', true);
      return false;
    }
    try {
      this.onStatus('Solicitando permiso de cámara…');
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      return await this.#beginStream('camera');
    } catch (err) {
      this.onStatus(`No se pudo abrir la cámara: ${String(err?.message ?? err)}`, true);
      return false;
    }
  }

  async startScreenCapture() {
    if (this.active && this.sourceMode === 'screen') return true;
    if (this.active) this.stop();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      this.onStatus('Tu navegador no admite captura de pestaña (disponible en Chrome/Edge/Firefox de escritorio). Usá el modo Espejo lento o Importar .pose.json.', true);
      return false;
    }
    try {
      this.onStatus('Elegí esta pestaña (o la ventana con YouTube) para leer al intérprete en vivo…');
      this.stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      return await this.#beginStream('screen');
    } catch (err) {
      this.onStatus(`Captura de pestaña cancelada: ${String(err?.message ?? err)}`, true);
      return false;
    }
  }

  async #beginStream(mode) {
    this.sourceMode = mode;
    this.video.srcObject = this.stream;
    const track = this.stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener('ended', () => {
        if (this.active) this.stop();
      }, { once: true });
    }
    await this.video.play();
    this.canvas.width = this.video.videoWidth || 640;
    this.canvas.height = this.video.videoHeight || 480;
    this.active = true;
    this.lastSmoothed = null;

    const srcLabel = mode === 'screen' ? 'Captura de pestaña activa' : 'Cámara activa';
    this.onStatus(`${srcLabel} · cargando detectores de cuerpo, manos y rostro (MediaPipe)…`);
    loadMediaPipeVision()
      .then((models) => {
        this.models = models;
        this.modelsFailed = false;
        if (this.active) {
          const faceMsg = models.faceLandmarker ? 'cuerpo, codos, manos y rostro' : 'cuerpo, codos y manos';
          this.onStatus(`Listo: tracking de ${faceMsg} activo en vivo (100 % local, sin guardar video).`);
        }
      })
      .catch(() => {
        this.modelsFailed = true;
        if (this.active) this.onStatus(`${srcLabel} (sin conexión al modelo MediaPipe; podés grabar igual en modo asistido).`);
      });

    this.#loop();
    return true;
  }

  stop() {
    this.active = false;
    this.recording = false;
    this.sourceMode = null;
    this.lastSmoothed = null;
    cancelAnimationFrame(this.raf);
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.onStatus('Captura detenida.');
  }

  startRecording() {
    this.recordedFrames = [];
    this.recording = true;
    this.recordStartedAt = performance.now();
    this.lastSampleAt = 0;
  }

  stopRecording() {
    this.recording = false;
    const duration = Math.max(0.8, Math.round(((performance.now() - this.recordStartedAt) / 1000) * 10) / 10);
    if (!this.recordedFrames.length && this.modelsFailed) {
      this.recordedFrames = buildDemoSignFrames(24);
    }
    return { frames: [...this.recordedFrames], duration };
  }

  #drawOverlay(poseLm, handsLm, faceLm, region) {
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const rx = region.x * canvas.width;
    const ry = region.y * canvas.height;
    const rw = region.w * canvas.width;
    const rh = region.h * canvas.height;
    if (region.w < 0.99 || region.h < 0.99) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
    }
    if (!poseLm?.length) return;

    const px = (pt) => rx + pt.x * rw;
    const py = (pt) => ry + pt.y * rh;

    // Esqueleto: hombros, brazos, codos, muñecas y torso
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
    for (const [a, b] of POSE_CONNECTIONS) {
      const pa = poseLm[a];
      const pb = poseLm[b];
      if (!pa || !pb || (pa.visibility ?? 1) < 0.35 || (pb.visibility ?? 1) < 0.35) continue;
      ctx.beginPath();
      ctx.moveTo(px(pa), py(pa));
      ctx.lineTo(px(pb), py(pb));
      ctx.stroke();
    }

    // Articulaciones principales (codos resaltados en naranja para feedback visual)
    for (const idx of [0, 11, 12, 13, 14, 15, 16, 23, 24]) {
      const pt = poseLm[idx];
      if (!pt || (pt.visibility ?? 1) < 0.35) continue;
      ctx.fillStyle = idx === 13 || idx === 14 ? '#fb923c' : '#fde047';
      ctx.beginPath();
      ctx.arc(px(pt), py(pt), idx === 13 || idx === 14 ? 5.5 : 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Manos (21 puntos + conexiones de dedos)
    if (handsLm?.length) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
      ctx.fillStyle = '#34d399';
      for (const hand of handsLm) {
        for (const [a, b] of HAND_CONNECTIONS) {
          const pa = hand[a];
          const pb = hand[b];
          if (!pa || !pb) continue;
          ctx.beginPath();
          ctx.moveTo(px(pa), py(pa));
          ctx.lineTo(px(pb), py(pb));
          ctx.stroke();
        }
        for (const pt of hand) {
          ctx.beginPath();
          ctx.arc(px(pt), py(pt), 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Puntos faciales clave (cejas, boca, contorno)
    if (faceLm?.length) {
      ctx.fillStyle = 'rgba(244, 114, 182, 0.9)';
      for (const idx of FACE_KEY_INDICES) {
        const pt = faceLm[idx];
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(px(pt), py(pt), 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  #loop() {
    if (!this.active) return;
    this.raf = requestAnimationFrame(() => this.#loop());
    if (this.video.readyState < 2) return;

    const now = performance.now();
    // Muestreo a ~15 fps para mantener bajo consumo de CPU/batería (ideal en celulares)
    if (now - this.lastSampleAt < 66) return;
    this.lastSampleAt = now;

    if (!this.models) return;
    try {
      const region = this.sourceMode === 'screen' ? (this.crop ?? CROP_PRESETS.full) : CROP_PRESETS.full;
      let inputSource = this.video;
      let srcW = this.video.videoWidth || this.canvas.width || 640;
      let srcH = this.video.videoHeight || this.canvas.height || 480;

      if (region.w < 0.99 || region.h < 0.99) {
        const cw = Math.max(160, Math.round(srcW * region.w));
        const ch = Math.max(160, Math.round(srcH * region.h));
        if (!this.cropCanvas) {
          this.cropCanvas = document.createElement('canvas');
          this.cropCtx = this.cropCanvas.getContext('2d');
        }
        if (this.cropCanvas.width !== cw || this.cropCanvas.height !== ch) {
          this.cropCanvas.width = cw;
          this.cropCanvas.height = ch;
        }
        this.cropCtx.drawImage(
          this.video,
          Math.round(srcW * region.x),
          Math.round(srcH * region.y),
          cw,
          ch,
          0,
          0,
          cw,
          ch,
        );
        inputSource = this.cropCanvas;
        srcW = cw;
        srcH = ch;
      }

      const poseRes = this.models.poseLandmarker.detectForVideo(inputSource, now);
      const handRes = this.models.handLandmarker.detectForVideo(inputSource, now);
      const faceRes = this.models.faceLandmarker?.detectForVideo(inputSource, now);

      const poseLm = poseRes?.landmarks?.[0] ?? null;
      const hands = handRes?.landmarks ?? [];
      const handedness = handRes?.handedness ?? [];
      const faceLm = faceRes?.faceLandmarks?.[0] ?? null;
      const faceBlendshapes = faceRes?.faceBlendshapes?.[0] ?? null;

      const { right: rightHand, left: leftHand } = assignHands(hands, handedness, poseLm);
      this.#drawOverlay(poseLm, hands, faceLm, region);

      const aspect = srcW > 0 ? srcH / srcW : 1;
      const rawFrame = normalizeLandmarks(poseLm, rightHand, leftHand, {
        aspect,
        faceLm,
        faceBlendshapes,
      });
      if (rawFrame) {
        const smoothed = smoothFrame(this.lastSmoothed, rawFrame, 0.58);
        this.lastSmoothed = smoothed;
        if (this.recording) this.recordedFrames.push(smoothed);
        this.onFrame(smoothed, this.recordedFrames.length);
      }
    } catch {
      // Ignorar cuadros transitorios durante cambio de resolución
    }
  }
}
