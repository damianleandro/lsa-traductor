/**
 * Capturador de cámara y tracking corporal/manual en el navegador.
 * - Abre la cámara frontal del dispositivo con getUserMedia (100 % local).
 * - Carga MediaPipe Tasks Vision (PoseLandmarker + HandLandmarker) bajo demanda
 *   desde CDN para extraer únicamente coordenadas 3D normalizadas (sin guardar video).
 * - Dibuja el esqueleto en vivo sobre un <canvas> superpuesto para dar feedback
 *   visual inmediato al profesor sordo.
 */
import { normalizeLandmarks } from '../lib/poseRetarget.js';

const VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18';
const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
];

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
    return { poseLandmarker, handLandmarker };
  })().catch((err) => {
    visionBundlePromise = null;
    throw err;
  });
  return visionBundlePromise;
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

      this.onStatus('Cámara activa · cargando detector de pose y manos (MediaPipe)…');
      loadMediaPipeVision()
        .then((models) => {
          this.models = models;
          this.modelsFailed = false;
          if (this.active) this.onStatus('Listo: tracking de cuerpo y manos activo en vivo (100 % local).');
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
    // Si no hubo modelo MediaPipe disponible, generar una secuencia mínima asistida
    if (!this.recordedFrames.length && this.modelsFailed) {
      for (let i = 0; i < 18; i++) {
        const t = i / 17;
        const s = Math.sin(t * Math.PI);
        this.recordedFrames.push({
          rs: [-0.5, 0, 0],
          re: [-0.62, 0.35 - 0.15 * s, -0.15],
          rw: [-0.35 + 0.25 * Math.sin(t * Math.PI * 2), -0.15 - 0.25 * s, -0.35],
          ls: [0.5, 0, 0],
          le: [0.62, 0.45, -0.1],
          lw: [0.42, 0.25, -0.25],
          head: [0.04 * s, 0, 0],
          rFingers: [0.15, 0.1, 0.1, 0.12, 0.15],
          lFingers: [0.2, 0.18, 0.18, 0.2, 0.2],
        });
      }
    }
    return { frames: [...this.recordedFrames], duration };
  }

  #drawOverlay(poseLm, handsLm) {
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!poseLm?.length) return;

    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
    for (const [a, b] of POSE_CONNECTIONS) {
      const pa = poseLm[a];
      const pb = poseLm[b];
      if (!pa || !pb) continue;
      ctx.beginPath();
      ctx.moveTo(pa.x * canvas.width, pa.y * canvas.height);
      ctx.lineTo(pb.x * canvas.width, pb.y * canvas.height);
      ctx.stroke();
    }

    ctx.fillStyle = '#fde047';
    for (const idx of [0, 11, 12, 13, 14, 15, 16]) {
      const pt = poseLm[idx];
      if (!pt) continue;
      ctx.beginPath();
      ctx.arc(pt.x * canvas.width, pt.y * canvas.height, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (handsLm?.length) {
      ctx.fillStyle = '#34d399';
      for (const hand of handsLm) {
        for (const pt of hand) {
          ctx.beginPath();
          ctx.arc(pt.x * canvas.width, pt.y * canvas.height, 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  #loop() {
    if (!this.active) return;
    this.raf = requestAnimationFrame(() => this.#loop());
    if (this.video.readyState < 2) return;

    const now = performance.now();
    // Muestreo a ~15 fps para mantener bajo consumo de CPU/batería
    if (now - this.lastSampleAt < 66) return;
    this.lastSampleAt = now;

    if (!this.models) return;
    try {
      const poseRes = this.models.poseLandmarker.detectForVideo(this.video, now);
      const handRes = this.models.handLandmarker.detectForVideo(this.video, now);
      const poseLm = poseRes?.landmarks?.[0] ?? null;
      const hands = handRes?.landmarks ?? [];
      const handedness = handRes?.handedness ?? [];

      let rightHand = null;
      let leftHand = null;
      hands.forEach((h, i) => {
        const label = handedness[i]?.[0]?.categoryName?.toLowerCase();
        if (label === 'right') rightHand = h;
        else if (label === 'left') leftHand = h;
        else if (!rightHand) rightHand = h;
        else leftHand = h;
      });

      this.#drawOverlay(poseLm, hands);
      const frame = normalizeLandmarks(poseLm, rightHand, leftHand);
      if (frame) {
        if (this.recording) this.recordedFrames.push(frame);
        this.onFrame(frame, this.recordedFrames.length);
      }
    } catch {
      // Ignorar cuadros transitorios durante cambio de resolución
    }
  }
}
