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

export class CameraPoseTracker {
  constructor(videoEl, canvasEl, { onFrame, onStatus } = {}) {
    this.video = videoEl;
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.onFrame = onFrame ?? (() => {});
    this.onStatus = onStatus ?? (() => {});

    this.stream = null;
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

  async start() {
    if (this.active) return true;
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
      this.video.srcObject = this.stream;
      await this.video.play();
      this.canvas.width = this.video.videoWidth || 640;
      this.canvas.height = this.video.videoHeight || 480;
      this.active = true;
      this.lastSmoothed = null;

      this.onStatus('Cámara activa · cargando detectores de cuerpo, manos y rostro (MediaPipe)…');
      loadMediaPipeVision()
        .then((models) => {
          this.models = models;
          this.modelsFailed = false;
          if (this.active) {
            const faceMsg = models.faceLandmarker ? 'cuerpo, codos, manos y rostro' : 'cuerpo, codos y manos';
            this.onStatus(`Listo: tracking de ${faceMsg} activo en vivo (100 % local).`);
          }
        })
        .catch(() => {
          this.modelsFailed = true;
          if (this.active) this.onStatus('Cámara activa (sin conexión al modelo MediaPipe; podés grabar igual en modo asistido).');
        });

      this.#loop();
      return true;
    } catch (err) {
      this.onStatus(`No se pudo abrir la cámara: ${String(err?.message ?? err)}`, true);
      return false;
    }
  }

  stop() {
    this.active = false;
    this.recording = false;
    this.lastSmoothed = null;
    cancelAnimationFrame(this.raf);
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.onStatus('Cámara detenida.');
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

  #drawOverlay(poseLm, handsLm, faceLm) {
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!poseLm?.length) return;

    // Esqueleto: hombros, brazos, codos, muñecas y torso
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
    for (const [a, b] of POSE_CONNECTIONS) {
      const pa = poseLm[a];
      const pb = poseLm[b];
      if (!pa || !pb || (pa.visibility ?? 1) < 0.35 || (pb.visibility ?? 1) < 0.35) continue;
      ctx.beginPath();
      ctx.moveTo(pa.x * canvas.width, pa.y * canvas.height);
      ctx.lineTo(pb.x * canvas.width, pb.y * canvas.height);
      ctx.stroke();
    }

    // Articulaciones principales (codos resaltados en naranja para feedback visual)
    for (const idx of [0, 11, 12, 13, 14, 15, 16, 23, 24]) {
      const pt = poseLm[idx];
      if (!pt || (pt.visibility ?? 1) < 0.35) continue;
      ctx.fillStyle = idx === 13 || idx === 14 ? '#fb923c' : '#fde047';
      ctx.beginPath();
      ctx.arc(pt.x * canvas.width, pt.y * canvas.height, idx === 13 || idx === 14 ? 5.5 : 4.2, 0, Math.PI * 2);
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
          ctx.moveTo(pa.x * canvas.width, pa.y * canvas.height);
          ctx.lineTo(pb.x * canvas.width, pb.y * canvas.height);
          ctx.stroke();
        }
        for (const pt of hand) {
          ctx.beginPath();
          ctx.arc(pt.x * canvas.width, pt.y * canvas.height, 2.5, 0, Math.PI * 2);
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
        ctx.arc(pt.x * canvas.width, pt.y * canvas.height, 2.2, 0, Math.PI * 2);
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
      const poseRes = this.models.poseLandmarker.detectForVideo(this.video, now);
      const handRes = this.models.handLandmarker.detectForVideo(this.video, now);
      const faceRes = this.models.faceLandmarker?.detectForVideo(this.video, now);

      const poseLm = poseRes?.landmarks?.[0] ?? null;
      const hands = handRes?.landmarks ?? [];
      const handedness = handRes?.handedness ?? [];
      const faceLm = faceRes?.faceLandmarks?.[0] ?? null;
      const faceBlendshapes = faceRes?.faceBlendshapes?.[0] ?? null;

      const { right: rightHand, left: leftHand } = assignHands(hands, handedness, poseLm);
      this.#drawOverlay(poseLm, hands, faceLm);

      const aspect = this.canvas.width > 0 ? this.canvas.height / this.canvas.width : 1;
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
