/**
 * Normalización y retargeting biomecánico (MediaPipe Pose + Hand Landmarks → Humanoide 3D).
 * Convierte landmarks capturados desde la cámara del docente sordo en:
 *  1) Frames compactos y anónimos (`lsa-pose-v1`), invariantes a posición/distancia de cámara.
 *  2) Rotaciones articulares (hombros, codos, cabeza y 5 dedos por mano) con límites anatómicos.
 *  3) Interpolación continua a 60 fps entre cuadros capturados y métricas de calidad.
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const round3 = (n) => Math.round(n * 1000) / 1000;

function dist3(a, b) {
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(dx, dy, dz);
}

/**
 * Estima la flexión (curl en [0.05..1.4]) de cada dedo [pulgar, índice, medio, anular, meñique]
 * a partir de los 21 landmarks de una mano de MediaPipe.
 */
export function extractFingerCurls(handLm) {
  if (!Array.isArray(handLm) || handLm.length < 21) return null;
  const wrist = handLm[0];
  const palmSize = dist3(wrist, handLm[9]) || 0.08;

  // Pulgar: distancia de punta (4) al nudillo del meñique (17) normalizada por tamaño de palma
  const thumbSpread = dist3(handLm[4], handLm[17]) / palmSize;
  const thumbCurl = clamp(1.35 - thumbSpread * 0.72, 0.05, 1.35);

  // Resto de los dedos: razón distancia(muñeca, punta) / distancia(muñeca, MCP)
  const fingerIdx = [
    [5, 8],   // índice
    [9, 12],  // medio
    [13, 16], // anular
    [17, 20], // meñique
  ];
  const curls = [round3(thumbCurl)];
  for (const [mcp, tip] of fingerIdx) {
    const baseD = dist3(wrist, handLm[mcp]) || 0.05;
    const tipD = dist3(wrist, handLm[tip]);
    const ratio = tipD / baseD;
    // ratio ~1.85 = extendido (curl ~0.06), ratio ~0.85 = cerrado (curl ~1.38)
    const curl = clamp((1.88 - ratio) * 1.35, 0.06, 1.4);
    curls.push(round3(curl));
  }
  return curls;
}

/**
 * Normaliza los landmarks de MediaPipe (33 de pose + 21 por mano) respecto al
 * punto medio y ancho de hombros. Descarta toda información de video/imagen.
 */
export function normalizeLandmarks(poseLm, rightHandLm = null, leftHandLm = null) {
  if (!Array.isArray(poseLm) || poseLm.length < 17) return null;

  const ls = poseLm[11]; // hombro izquierdo
  const rs = poseLm[12]; // hombro derecho
  const ox = (ls.x + rs.x) / 2;
  const oy = (ls.y + rs.y) / 2;
  const oz = ((ls.z ?? 0) + (rs.z ?? 0)) / 2;
  const scale = Math.hypot(ls.x - rs.x, ls.y - rs.y) || 0.25;

  const norm = (pt) => [
    round3((pt.x - ox) / scale),
    round3((pt.y - oy) / scale),
    round3(((pt.z ?? 0) - oz) / scale),
  ];

  const nose = norm(poseLm[0]);
  const re = norm(poseLm[14]);
  const rw = norm(poseLm[16]);
  const le = norm(poseLm[13]);
  const lw = norm(poseLm[15]);

  const rFingers = extractFingerCurls(rightHandLm);
  const lFingers = extractFingerCurls(leftHandLm);

  return {
    rs: norm(rs),
    re,
    rw,
    ls: norm(ls),
    le,
    lw,
    head: [
      round3(clamp((nose[1] + 0.55) * 0.45, -0.35, 0.35)),
      round3(clamp(-nose[0] * 0.65, -0.45, 0.45)),
      0,
    ],
    rFingers: rFingers ?? undefined,
    lFingers: lFingers ?? undefined,
  };
}

/**
 * Convierte un frame normalizado (`lsa-pose-v1`) en ángulos articulares para HumanoidAvatar.
 */
export function retargetPoseFrame(frame) {
  const f = frame ?? {};
  const rs = f.rs ?? [-0.5, 0, 0];
  const re = f.re ?? [-0.65, 0.55, -0.1];
  const rw = f.rw ?? [-0.45, 0.2, -0.3];
  const ls = f.ls ?? [0.5, 0, 0];
  const le = f.le ?? [0.65, 0.55, -0.1];
  const lw = f.lw ?? [0.45, 0.2, -0.3];

  const solveArm = (sh, el, wr, sideSign) => {
    // Vectores de brazo superior y antebrazo en espacio de cámara normalizado (Y hacia abajo)
    const udx = el[0] - sh[0];
    const udy = el[1] - sh[1];
    const udz = el[2] - sh[2];
    const fdx = wr[0] - el[0];
    const fdy = wr[1] - el[1];
    const fdz = wr[2] - el[2];

    // Elevación frontal del hombro (negativo levanta el brazo hacia adelante/arriba)
    const shPitch = clamp(-Math.atan2(-udz + 0.35, Math.max(0.15, udy + 0.6)) - (0.35 - wr[1]) * 0.55, -1.65, 0.45);
    // Aducción/abducción horizontal
    const shYaw = clamp((wr[0] - sh[0]) * -0.65 * sideSign, -0.65, 0.75) * sideSign;
    const shRoll = clamp((udx * sideSign - 0.15) * -0.55 * sideSign, -0.85, 0.85);

    // Flexión del codo basada en ángulo entre brazo superior y antebrazo
    const uLen = Math.hypot(udx, udy, udz) || 1;
    const fLen = Math.hypot(fdx, fdy, fdz) || 1;
    const dot = clamp((udx * fdx + udy * fdy + udz * fdz) / (uLen * fLen), -1, 1);
    const bend = Math.acos(dot); // 0 = recto, PI = totalmente doblado
    const elPitch = clamp(-bend * 0.95 - (fdy < 0 ? 0.35 : 0), -2.05, -0.15);
    const elRoll = clamp(fdx * -0.45, -0.6, 0.6);

    return {
      shoulder: [round3(shPitch), round3(shYaw), round3(shRoll)],
      elbow: [round3(elPitch), 0, round3(elRoll)],
      wrist: [0, 0, 0],
    };
  };

  const right = solveArm(rs, re, rw, -1);
  const left = solveArm(ls, le, lw, 1);

  return {
    head: f.head ?? [0, 0, 0],
    rShoulder: right.shoulder,
    rElbow: right.elbow,
    rWrist: right.wrist,
    rHand: f.rHand ?? 'open',
    rFingers: Array.isArray(f.rFingers) ? f.rFingers : null,
    lShoulder: left.shoulder,
    lElbow: left.elbow,
    lWrist: left.wrist,
    lHand: f.lHand ?? 'open',
    lFingers: Array.isArray(f.lFingers) ? f.lFingers : null,
    face: f.face ?? 'neutral',
  };
}

function lerpVec(a, b, k) {
  return a.map((v, i) => lerp(v, b[i] ?? v, k));
}

/**
 * Interpola suavemente una secuencia de frames capturados para t en [0, 1].
 */
export function interpolatePoseFrames(frames, t) {
  if (!Array.isArray(frames) || !frames.length) return retargetPoseFrame(null);
  if (frames.length === 1) return retargetPoseFrame(frames[0]);

  const pos = clamp(t, 0, 1) * (frames.length - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(frames.length - 1, i0 + 1);
  const k = pos - i0;

  const p0 = retargetPoseFrame(frames[i0]);
  const p1 = retargetPoseFrame(frames[i1]);

  return {
    head: lerpVec(p0.head, p1.head, k),
    rShoulder: lerpVec(p0.rShoulder, p1.rShoulder, k),
    rElbow: lerpVec(p0.rElbow, p1.rElbow, k),
    rWrist: lerpVec(p0.rWrist, p1.rWrist, k),
    rHand: p1.rHand,
    rFingers: p0.rFingers && p1.rFingers ? lerpVec(p0.rFingers, p1.rFingers, k) : (p1.rFingers ?? p0.rFingers),
    lShoulder: lerpVec(p0.lShoulder, p1.lShoulder, k),
    lElbow: lerpVec(p0.lElbow, p1.lElbow, k),
    lWrist: lerpVec(p0.lWrist, p1.lWrist, k),
    lHand: p1.lHand,
    lFingers: p0.lFingers && p1.lFingers ? lerpVec(p0.lFingers, p1.lFingers, k) : (p1.lFingers ?? p0.lFingers),
    face: p1.face,
  };
}

/**
 * Evalúa la calidad de una captura de cámara para dar retroalimentación útil al docente.
 */
export function summarizeCaptureQuality(frames) {
  const count = Array.isArray(frames) ? frames.length : 0;
  if (count < 5) {
    return {
      ok: false,
      score: 0.2,
      frames: count,
      handRatio: 0,
      feedback: 'La captura fue muy corta (menos de 5 cuadros). Probá grabar entre 1,5 y 3 segundos.',
    };
  }
  let handsDetected = 0;
  let motion = 0;
  for (let i = 0; i < count; i++) {
    const f = frames[i];
    if (f.rFingers || f.lFingers) handsDetected++;
    if (i > 0 && f.rw && frames[i - 1].rw) {
      motion += Math.hypot(
        f.rw[0] - frames[i - 1].rw[0],
        f.rw[1] - frames[i - 1].rw[1],
      );
    }
  }
  const handRatio = Math.round((handsDetected / count) * 100);
  const ok = count >= 8;
  const feedback = handRatio >= 60
    ? `Excelente captura: ${count} cuadros y manos detectadas en el ${handRatio}% del tiempo.`
    : `Captura guardada (${count} cuadros), pero las manos se vieron poco (${handRatio}%). Si podés, alejate un paso y mejorá la luz.`;

  return {
    ok,
    score: round3(clamp(0.4 + (handRatio / 100) * 0.45 + Math.min(0.15, motion * 0.1), 0, 1)),
    frames: count,
    handRatio,
    feedback,
  };
}
