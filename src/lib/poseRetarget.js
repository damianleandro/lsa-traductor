/**
 * Normalización y retargeting biomecánico (MediaPipe Pose + Hands + Face → Humanoide 3D).
 *
 * v2 (auditoría del humanoide):
 *  - Cinemática inversa VECTORIAL de 2 huesos: la dirección real del brazo superior y del
 *    antebrazo se convierte en la rotación exacta del hombro (incluido el giro del plano del
 *    codo) y en la flexión del codo. Ya no hay heurísticas: el codo del humanoide queda donde
 *    estaba el codo de la persona.
 *  - Orientación de MUÑECA calculada desde la palma (muñeca → nudillo medio y eje índice↔meñique),
 *    incluye flexión/extensión, desviación y prono-supinación.
 *  - Flexión de los 5 dedos por ángulos articulares 3D (invariante a la rotación de la mano)
 *    + separación de dedos (diferencia U/V, abierta/cerrada).
 *  - TORSO: inclinación lateral, giro y (si se ven las caderas) inclinación hacia adelante.
 *  - CABEZA relativa al torso (asentir, negar, inclinar) desde orejas/ojos/boca o Face Mesh.
 *  - ROSTRO: cejas (pregunta / ceño), boca abierta, sonrisa, parpadeo, labios (blendshapes).
 *
 * Convenciones:
 *  - Frame normalizado `lsa-pose-v1` (compatible hacia atrás): coordenadas de cámara con origen en
 *    el punto medio de los hombros y escala = ancho de hombros. x → derecha de la imagen,
 *    y → abajo, z → profundidad (negativo = hacia la cámara).
 *  - Espacio del avatar (Three.js): X = x, Y = −y, Z = −z. El humanoide mira hacia +Z (la cámara).
 *  - Euler en orden 'XYZ' (el mismo que usa Three.js por defecto).
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const round3 = (n) => Math.round(n * 1000) / 1000;
const round2 = (n) => Math.round(n * 100) / 100;
const DEG = 180 / Math.PI;

/* ------------------------------------------------------------------ */
/* Álgebra vectorial mínima (sin dependencias, testeable en Node)      */
/* ------------------------------------------------------------------ */
export const vec = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  },
  angle: (a, b) => {
    const la = Math.hypot(...a);
    const lb = Math.hypot(...b);
    if (la < 1e-9 || lb < 1e-9) return 0;
    return Math.acos(clamp((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb), -1, 1));
  },
};

/** Proyección de `v` sobre el plano perpendicular a `axis` (unitario). */
function perpendicular(v, axis) {
  return vec.sub(v, vec.scale(axis, vec.dot(v, axis)));
}

/** Cámara normalizada → espacio del avatar. */
export function toAvatarSpace(v) {
  return [v[0], -v[1], -v[2]];
}

/* Matrices 3×3 en filas: m[r][c]. Las columnas son los ejes locales en espacio padre. */
export function matFromBasis(ex, ey, ez) {
  return [
    [ex[0], ey[0], ez[0]],
    [ex[1], ey[1], ez[1]],
    [ex[2], ey[2], ez[2]],
  ];
}

export function matMul(a, b) {
  const r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return r;
}

export function matTranspose(m) {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

export function matApply(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

const rotX = (a) => [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
const rotY = (a) => [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
const rotZ = (a) => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];

/**
 * Euler → matriz, con el mismo significado que THREE.Euler(x, y, z, order).
 * 'XYZ' (por defecto) = Rx·Ry·Rz. 'YXZ' = Ry·Rx·Rz (se usa en la muñeca: primero el giro
 * del antebrazo / prono-supinación, después flexión y desviación).
 */
export function eulerToMat([x, y, z], order = 'XYZ') {
  const R = { X: rotX(x), Y: rotY(y), Z: rotZ(z) };
  return matMul(matMul(R[order[0]], R[order[1]]), R[order[2]]);
}

/** Matriz de rotación → Euler (misma descomposición que Three.js Euler.setFromRotationMatrix). */
export function matToEuler(m, order = 'XYZ') {
  if (order === 'YXZ') {
    const m23 = m[1][2];
    const x = Math.asin(-clamp(m23, -1, 1));
    if (Math.abs(m23) < 0.9999999) {
      return [x, Math.atan2(m[0][2], m[2][2]), Math.atan2(m[1][0], m[1][1])];
    }
    return [x, Math.atan2(-m[2][0], m[0][0]), 0];
  }
  const m13 = m[0][2];
  const y = Math.asin(clamp(m13, -1, 1));
  let x;
  let z;
  if (Math.abs(m13) < 0.9999999) {
    x = Math.atan2(-m[1][2], m[2][2]);
    z = Math.atan2(-m[0][1], m[0][0]);
  } else {
    x = Math.atan2(m[2][1], m[1][1]);
    z = 0;
  }
  return [x, y, z];
}

function clampEuler(e, lim) {
  return [clamp(e[0], -lim[0], lim[0]), clamp(e[1], -lim[1], lim[1]), clamp(e[2], -lim[2], lim[2])];
}

/** Base ortonormal a partir de un eje lateral (izquierda→ derecha del personaje = +X) y un "arriba" aproximado. */
function basisFromLateralUp(lateral, upApprox) {
  const ex = vec.norm(lateral);
  let ey = vec.norm(perpendicular(upApprox, ex));
  if (vec.len(ey) < 0.5) ey = vec.norm(perpendicular([0, 1, 0], ex));
  const ez = vec.cross(ex, ey);
  return matFromBasis(ex, ey, ez);
}

/* ------------------------------------------------------------------ */
/* Dimensiones del rig del humanoide (deben coincidir con avatar.js)   */
/* ------------------------------------------------------------------ */
export const RIG = {
  spinePivot: [0, 0.7, 0],
  shoulderOffset: 0.29, // ± X desde la columna
  shoulderHeight: 0.48, // sobre el pivote de la columna
  upperArm: 0.30,
  forearm: 0.28,
  hand: 0.17,
  headPivot: [0, 0.66, 0], // relativo a la columna
};

/** Orden de Euler de la muñeca (debe coincidir con wrist.rotation.order en avatar.js). */
export const WRIST_ORDER = 'YXZ';

export const REST_ARMS = {
  rShoulder: [0.18, 0.05, -0.14],
  rElbow: [-0.45, 0, 0.1],
  lShoulder: [0.18, -0.05, 0.14],
  lElbow: [-0.45, 0, -0.1],
};

const LIMITS = {
  torso: [0.45, 0.7, 0.4],
  head: [0.65, 1.0, 0.55],
  wrist: [1.45, Math.PI, 0.95], // flexión ±83°, giro de antebrazo ±180°, desviación ±54°
  elbowBend: 2.55,
};

/* ------------------------------------------------------------------ */
/* Manos                                                               */
/* ------------------------------------------------------------------ */
function p3(pt, aspect = 1) {
  return [pt.x ?? 0, (pt.y ?? 0) * aspect, pt.z ?? 0];
}

const FINGER_CHAINS = [
  [1, 2, 3, 4],    // pulgar (CMC, MCP, IP, punta)
  [5, 6, 7, 8],    // índice
  [9, 10, 11, 12], // medio
  [13, 14, 15, 16],// anular
  [17, 18, 19, 20],// meñique
];

/**
 * Flexión (curl en [0.05..1.4]) de cada dedo [pulgar, índice, medio, anular, meñique].
 * Se calcula con la suma de ángulos articulares 3D (MCP + PIP + DIP), por lo que no depende
 * de hacia dónde apunte la mano respecto de la cámara.
 */
export function extractFingerCurls(handLm, aspect = 1) {
  if (!Array.isArray(handLm) || handLm.length < 21) return null;
  const P = handLm.map((pt) => p3(pt, aspect));
  const wrist = P[0];
  const palmSize = vec.len(vec.sub(P[9], wrist)) || 0.08;
  const curls = [];

  FINGER_CHAINS.forEach((chain, fi) => {
    const [a, b, c, d] = chain.map((i) => P[i]);
    const s0 = vec.sub(a, wrist);
    const s1 = vec.sub(b, a);
    const s2 = vec.sub(c, b);
    const s3 = vec.sub(d, c);
    if (fi === 0) {
      // Pulgar: flexión de sus articulaciones + oposición hacia el meñique
      const bend = vec.angle(s1, s2) + vec.angle(s2, s3);
      const spread = vec.len(vec.sub(P[4], P[17])) / palmSize;
      const spreadCurl = clamp(1.35 - spread * 0.72, 0.05, 1.35);
      curls.push(round3(clamp(spreadCurl * 0.6 + bend * 0.45, 0.05, 1.35)));
    } else {
      const bend = vec.angle(s0, s1) + vec.angle(s1, s2) + vec.angle(s2, s3);
      curls.push(round3(clamp((bend - 0.12) * 0.45, 0.05, 1.4)));
    }
  });
  return curls;
}

/**
 * Separación media entre dedos (0 = juntos, 1 = muy abiertos). Diferencia U/V, B/abierta.
 * Se mide con la falange proximal proyectada sobre el plano de la palma, así un dedo
 * flexionado no se confunde con un dedo separado.
 */
export function extractFingerSpread(handLm, aspect = 1) {
  if (!Array.isArray(handLm) || handLm.length < 21) return null;
  const P = handLm.map((pt) => p3(pt, aspect));
  const normal = vec.norm(vec.cross(vec.sub(P[5], P[0]), vec.sub(P[17], P[0])));
  if (vec.len(normal) < 0.5) return null;
  const proj = [[5, 6], [9, 10], [13, 14], [17, 18]].map(([m, p]) => {
    const seg = vec.sub(P[p], P[m]);
    const full = vec.len(seg) || 1e-6;
    const flat = perpendicular(seg, normal);
    return { flat, weight: vec.len(flat) / full };
  });
  let total = 0;
  let weights = 0;
  for (let i = 0; i < 3; i++) {
    const w = Math.min(proj[i].weight, proj[i + 1].weight);
    if (w < 0.2) continue;
    total += vec.angle(proj[i].flat, proj[i + 1].flat) * w;
    weights += w;
  }
  if (!weights) return 0;
  return round3(clamp((total / weights) / 0.35, 0, 1));
}

/** Orientación de la palma: dirección de los dedos y eje lateral hacia el pulgar (espacio de cámara). */
export function extractHandFrame(handLm, aspect = 1) {
  if (!Array.isArray(handLm) || handLm.length < 21) return null;
  const P = handLm.map((pt) => p3(pt, aspect));
  const dir = vec.norm(vec.sub(P[9], P[0]));
  const lat = vec.norm(vec.sub(P[5], P[17]));
  if (vec.len(dir) < 0.5 || vec.len(lat) < 0.5) return null;
  return { dir: dir.map(round3), lat: lat.map(round3) };
}

/**
 * Asigna las manos detectadas a la mano DERECHA/IZQUIERDA de la persona.
 * 1) Por cercanía con las muñecas del esqueleto (robusto, independiente del espejo).
 * 2) Si no hay esqueleto: la etiqueta de MediaPipe asume imagen espejada; como la cámara
 *    llega sin espejar, se invierte ("Left" → mano derecha de la persona).
 */
export function assignHands(hands, handedness, poseLm) {
  const out = { right: null, left: null };
  if (!Array.isArray(hands) || !hands.length) return out;
  const rw = poseLm?.[16];
  const lw = poseLm?.[15];
  const visOk = (p) => p && (p.visibility ?? 1) > 0.3;

  if (visOk(rw) && visOk(lw)) {
    const d = (h, w) => Math.hypot(h[0].x - w.x, h[0].y - w.y);
    if (hands.length === 1) {
      const h = hands[0];
      if (d(h, rw) <= d(h, lw)) out.right = h; else out.left = h;
    } else {
      const [h0, h1] = hands;
      const direct = d(h0, rw) + d(h1, lw);
      const swapped = d(h0, lw) + d(h1, rw);
      if (direct <= swapped) { out.right = h0; out.left = h1; } else { out.right = h1; out.left = h0; }
    }
    return out;
  }

  hands.forEach((h, i) => {
    const label = handedness?.[i]?.[0]?.categoryName?.toLowerCase();
    if (label === 'left' && !out.right) out.right = h;
    else if (label === 'right' && !out.left) out.left = h;
    else if (!out.right) out.right = h;
    else if (!out.left) out.left = h;
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Rostro                                                              */
/* ------------------------------------------------------------------ */

/** Blendshapes de MediaPipe FaceLandmarker → métricas faciales compactas (0..1). */
export function extractFaceMetrics(blendshapes) {
  const list = Array.isArray(blendshapes) ? blendshapes : blendshapes?.categories;
  if (!Array.isArray(list) || !list.length) return null;
  const s = {};
  for (const c of list) s[c.categoryName] = c.score ?? 0;
  const g = (k) => s[k] ?? 0;
  return {
    brow: round2(clamp(g('browInnerUp') * 0.6 + (g('browOuterUpLeft') + g('browOuterUpRight')) * 0.3, 0, 1)),
    frown: round2(clamp((g('browDownLeft') + g('browDownRight')) / 2, 0, 1)),
    jaw: round2(clamp(g('jawOpen'), 0, 1)),
    smile: round2(clamp((g('mouthSmileLeft') + g('mouthSmileRight')) / 2, 0, 1)),
    blinkL: round2(clamp(g('eyeBlinkLeft'), 0, 1)),
    blinkR: round2(clamp(g('eyeBlinkRight'), 0, 1)),
    pucker: round2(clamp(g('mouthPucker'), 0, 1)),
    puff: round2(clamp(g('cheekPuff'), 0, 1)),
  };
}

/** Etiqueta facial gramatical (LSA) a partir de las métricas. */
export function classifyFace(fx) {
  if (!fx) return 'neutral';
  if (fx.brow > 0.45) return 'question';
  if (fx.frown > 0.45) return 'frown';
  if (fx.smile > 0.4) return 'smile';
  if (fx.jaw > 0.45) return 'open';
  return 'neutral';
}

/* ------------------------------------------------------------------ */
/* Normalización (landmarks → frame anónimo)                           */
/* ------------------------------------------------------------------ */

/**
 * Normaliza los landmarks de MediaPipe respecto al punto medio y ancho de hombros.
 * Descarta toda información de video/imagen: solo quedan ángulos y vectores anónimos.
 *
 * @param {Array} poseLm 33 landmarks de PoseLandmarker
 * @param {Array|null} rightHandLm 21 landmarks de la mano derecha de la persona
 * @param {Array|null} leftHandLm 21 landmarks de la mano izquierda de la persona
 * @param {object} [opts]
 * @param {number} [opts.aspect=1] alto/ancho del video (corrige la distorsión de coordenadas normalizadas)
 * @param {Array} [opts.faceLm] 478 landmarks de FaceLandmarker (opcional)
 * @param {Array} [opts.faceBlendshapes] blendshapes de FaceLandmarker (opcional)
 */
export function normalizeLandmarks(poseLm, rightHandLm = null, leftHandLm = null, opts = {}) {
  if (!Array.isArray(poseLm) || poseLm.length < 17) return null;
  const aspect = opts.aspect ?? 1;
  const P = (i) => {
    const pt = poseLm[i];
    return pt ? p3(pt, aspect) : null;
  };

  const ls = P(11);
  const rs = P(12);
  const origin = vec.scale(vec.add(ls, rs), 0.5);
  const scale = Math.hypot(ls[0] - rs[0], ls[1] - rs[1]) || 0.25;
  const norm = (v) => vec.scale(vec.sub(v, origin), 1 / scale).map(round3);

  // Muñeca: la mano detectada es más precisa en x/y que el esqueleto; se fusiona.
  const fuseWrist = (poseIdx, handLm) => {
    const w = P(poseIdx);
    if (handLm?.[0]) {
      const h = p3(handLm[0], aspect);
      return [h[0], h[1], w[2]];
    }
    return w;
  };

  const frame = {
    rs: norm(rs),
    re: norm(P(14)),
    rw: norm(fuseWrist(16, rightHandLm)),
    ls: norm(ls),
    le: norm(P(13)),
    lw: norm(fuseWrist(15, leftHandLm)),
  };

  // Visibilidad por brazo (codo + muñeca)
  const vis = (i) => poseLm[i]?.visibility;
  if (vis(14) != null && vis(16) != null) frame.rv = round2(Math.min(vis(14), vis(16)));
  if (vis(13) != null && vis(15) != null) frame.lv = round2(Math.min(vis(13), vis(15)));

  // Caderas (si están en cuadro) → inclinación hacia adelante del torso
  const hipsVisible = poseLm.length >= 25
    && (vis(23) ?? 0) > 0.5 && (vis(24) ?? 0) > 0.5;
  if (hipsVisible) frame.hc = norm(vec.scale(vec.add(P(23), P(24)), 0.5));

  // Torso (espacio del avatar)
  frame.torso = computeTorsoEuler(frame).map(round3);

  // Cabeza (mundo; el retargeting la hace relativa al torso)
  frame.head = computeHeadEuler(poseLm, opts.faceLm, aspect, frame.torso).map(round3);

  // Manos
  const rFingers = extractFingerCurls(rightHandLm, aspect);
  const lFingers = extractFingerCurls(leftHandLm, aspect);
  if (rFingers) {
    frame.rFingers = rFingers;
    frame.rSpread = extractFingerSpread(rightHandLm, aspect);
    const hf = extractHandFrame(rightHandLm, aspect);
    if (hf) { frame.rhDir = hf.dir; frame.rhLat = hf.lat; }
  }
  if (lFingers) {
    frame.lFingers = lFingers;
    frame.lSpread = extractFingerSpread(leftHandLm, aspect);
    const hf = extractHandFrame(leftHandLm, aspect);
    if (hf) { frame.lhDir = hf.dir; frame.lhLat = hf.lat; }
  }

  // Rostro (blendshapes)
  const fx = extractFaceMetrics(opts.faceBlendshapes);
  if (fx) {
    frame.fx = fx;
    frame.face = classifyFace(fx);
  }
  return frame;
}

/** Rotación del torso [x=inclinación adelante, y=giro, z=inclinación lateral] desde hombros (+ caderas). */
export function computeTorsoEuler(frame) {
  if (!frame?.ls || !frame?.rs) return [0, 0, 0];
  const lateral = vec.sub(toAvatarSpace(frame.ls), toAvatarSpace(frame.rs));
  if (vec.len(lateral) < 1e-6) return [0, 0, 0];
  const up = frame.hc ? vec.scale(toAvatarSpace(frame.hc), -1) : [0, 1, 0];
  const e = matToEuler(basisFromLateralUp(lateral, up));
  return clampEuler(e, LIMITS.torso);
}

/** Rotación de la cabeza en mundo desde Face Mesh (preciso) u orejas/ojos/boca del esqueleto. */
export function computeHeadEuler(poseLm, faceLm, aspect = 1, torso = [0, 0, 0]) {
  let lPt; let rPt; let top; let bottom;
  if (Array.isArray(faceLm) && faceLm.length >= 455) {
    // 454 = lateral izquierdo del rostro, 234 = lateral derecho, 10 = frente, 152 = mentón
    lPt = p3(faceLm[454], aspect); rPt = p3(faceLm[234], aspect);
    top = p3(faceLm[10], aspect); bottom = p3(faceLm[152], aspect);
  } else if (poseLm?.length >= 11) {
    lPt = p3(poseLm[7], aspect); rPt = p3(poseLm[8], aspect);
    top = vec.scale(vec.add(p3(poseLm[2], aspect), p3(poseLm[5], aspect)), 0.5);
    bottom = vec.scale(vec.add(p3(poseLm[9], aspect), p3(poseLm[10], aspect)), 0.5);
  }
  const shoulderW = poseLm?.[11] && poseLm?.[12]
    ? Math.hypot(poseLm[11].x - poseLm[12].x, (poseLm[11].y - poseLm[12].y) * aspect) : 0.25;

  if (lPt && rPt && vec.len(vec.sub(lPt, rPt)) > shoulderW * 0.15 && vec.len(vec.sub(top, bottom)) > shoulderW * 0.04) {
    const lateral = vec.sub(toAvatarSpace(lPt), toAvatarSpace(rPt));
    const up = vec.sub(toAvatarSpace(top), toAvatarSpace(bottom));
    const e = matToEuler(basisFromLateralUp(lateral, up));
    return [clamp(e[0], -0.9, 0.9), clamp(e[1], -1.2, 1.2), clamp(e[2], -0.8, 0.8)];
  }

  // Fallback mínimo: solo la nariz respecto de los hombros
  if (poseLm?.[0] && poseLm?.[11] && poseLm?.[12]) {
    const ox = (poseLm[11].x + poseLm[12].x) / 2;
    const oy = ((poseLm[11].y + poseLm[12].y) / 2) * aspect;
    const nx = (poseLm[0].x - ox) / (shoulderW || 0.25);
    const ny = (poseLm[0].y * aspect - oy) / (shoulderW || 0.25);
    return [
      clamp((ny + 0.55) * 0.45, -0.35, 0.35) + torso[0],
      clamp(-nx * 0.65, -0.45, 0.45) + torso[1],
      torso[2],
    ];
  }
  return [...torso];
}

/* ------------------------------------------------------------------ */
/* Retargeting (frame → ángulos del humanoide)                         */
/* ------------------------------------------------------------------ */

/**
 * Cinemática inversa de 2 huesos en el espacio local del torso.
 * Devuelve Euler del hombro, flexión del codo y la matriz mundial del antebrazo.
 */
export function solveArmIK(upperDir, foreDir) {
  const u = vec.norm(upperDir);
  const f = vec.norm(foreDir);
  if (vec.len(u) < 0.5 || vec.len(f) < 0.5) return null;
  const bend = clamp(vec.angle(u, f), 0, LIMITS.elbowBend);

  // Plano del codo: componente del antebrazo perpendicular al brazo superior.
  let n = perpendicular(f, u);
  const nLen = vec.len(n);
  // Brazo casi recto → plano ambiguo: se usa "adelante" (o "arriba" si el brazo apunta adelante).
  let ref = perpendicular([0, 0, 1], u);
  if (vec.len(ref) < 0.35) ref = perpendicular([0, 1, 0], u);
  ref = vec.norm(ref);
  if (nLen < 0.03) {
    const w = nLen / 0.03;
    n = vec.add(vec.scale(vec.norm(n), w), vec.scale(ref, 1 - w));
  }
  const ez = vec.norm(n);
  const ey = vec.scale(u, -1);
  const ex = vec.cross(ey, ez);
  const shoulderMat = matFromBasis(ex, ey, ez);
  const elbowMat = eulerToMat([-bend, 0, 0]);
  return {
    shoulder: matToEuler(shoulderMat),
    elbow: [-bend, 0, 0],
    bend,
    forearmMat: matMul(shoulderMat, elbowMat),
  };
}

/** Rotación local de la muñeca para que la palma del humanoide copie la de la persona. */
export function solveWrist(forearmMat, handDirAv, handLatAv, side) {
  if (!forearmMat || !handDirAv || !handLatAv) return [0, 0, 0];
  const hy = vec.norm(vec.scale(handDirAv, -1));
  // side −1 = mano derecha (pulgar hacia −X local), +1 = izquierda (pulgar hacia +X local)
  let hx = vec.norm(perpendicular(vec.scale(handLatAv, side < 0 ? -1 : 1), hy));
  if (vec.len(hx) < 0.5) return [0, 0, 0];
  const hz = vec.cross(hx, hy);
  hx = vec.cross(hy, hz);
  const handMat = matFromBasis(hx, hy, hz);
  const local = matMul(matTranspose(forearmMat), handMat);
  // Orden 'YXZ': giro del antebrazo (prono-supinación) + flexión/extensión + desviación
  return clampEuler(matToEuler(local, 'YXZ'), LIMITS.wrist);
}

/**
 * Convierte un frame normalizado (`lsa-pose-v1`) en ángulos articulares para HumanoidAvatar.
 */
export function retargetPoseFrame(frame) {
  const f = frame ?? {};
  const torso = Array.isArray(f.torso) ? clampEuler(f.torso, LIMITS.torso) : [0, 0, 0];
  const torsoMat = eulerToMat(torso);
  const torsoInv = matTranspose(torsoMat);
  const toLocal = (v) => matApply(torsoInv, toAvatarSpace(v));

  const solve = (sh, el, wr, visibility, hDir, hLat, side) => {
    const missing = !sh || !el || !wr || (visibility != null && visibility < 0.35);
    const rest = side < 0
      ? { shoulder: REST_ARMS.rShoulder, elbow: REST_ARMS.rElbow }
      : { shoulder: REST_ARMS.lShoulder, elbow: REST_ARMS.lElbow };
    if (missing) return { ...rest, wrist: [0, 0, 0], tracked: false };
    const ik = solveArmIK(toLocal(vec.sub(el, sh)), toLocal(vec.sub(wr, el)));
    if (!ik) return { ...rest, wrist: [0, 0, 0], tracked: false };
    const wrist = hDir && hLat ? solveWrist(ik.forearmMat, toLocal(hDir), toLocal(hLat), side) : [0, 0, 0];
    return {
      shoulder: ik.shoulder.map(round3),
      elbow: ik.elbow.map(round3),
      wrist: wrist.map(round3),
      tracked: true,
    };
  };

  const right = solve(f.rs, f.re, f.rw, f.rv, f.rhDir, f.rhLat, -1);
  const left = solve(f.ls, f.le, f.lw, f.lv, f.lhDir, f.lhLat, 1);

  // Cabeza relativa al torso
  const headWorld = Array.isArray(f.head) ? f.head : [0, 0, 0];
  const headLocal = Array.isArray(f.torso)
    ? matToEuler(matMul(torsoInv, eulerToMat(headWorld)))
    : headWorld;

  return {
    torso: torso.map(round3),
    head: clampEuler(headLocal, LIMITS.head).map(round3),
    rShoulder: right.shoulder,
    rElbow: right.elbow,
    rWrist: right.wrist,
    rHand: f.rHand ?? 'open',
    rFingers: Array.isArray(f.rFingers) ? f.rFingers : null,
    rSpread: typeof f.rSpread === 'number' ? f.rSpread : null,
    lShoulder: left.shoulder,
    lElbow: left.elbow,
    lWrist: left.wrist,
    lHand: f.lHand ?? 'open',
    lFingers: Array.isArray(f.lFingers) ? f.lFingers : null,
    lSpread: typeof f.lSpread === 'number' ? f.lSpread : null,
    face: f.face ?? (f.fx ? classifyFace(f.fx) : 'neutral'),
    faceBs: f.fx ?? null,
    tracked: { right: right.tracked, left: left.tracked },
  };
}

/* ------------------------------------------------------------------ */
/* Cinemática directa (verificación: misma jerarquía que avatar.js)    */
/* ------------------------------------------------------------------ */

/**
 * Posiciones mundiales de hombro, codo, muñeca y punta de la mano de cada brazo del humanoide
 * para una pose dada. Se usa en los tests para demostrar que el humanoide reproduce las
 * direcciones capturadas.
 */
export function forwardKinematics(pose) {
  const torsoMat = eulerToMat(pose.torso ?? [0, 0, 0]);
  const pivot = RIG.spinePivot;
  const arm = (side, sh, el, wr) => {
    const shoulderLocal = [side * RIG.shoulderOffset, RIG.shoulderHeight, 0];
    const shoulder = vec.add(pivot, matApply(torsoMat, shoulderLocal));
    const mS = matMul(torsoMat, eulerToMat(sh));
    const elbow = vec.add(shoulder, matApply(mS, [0, -RIG.upperArm, 0]));
    const mE = matMul(mS, eulerToMat(el));
    const wrist = vec.add(elbow, matApply(mE, [0, -RIG.forearm, 0]));
    const mW = matMul(mE, eulerToMat(wr ?? [0, 0, 0], WRIST_ORDER));
    const handTip = vec.add(wrist, matApply(mW, [0, -RIG.hand, 0]));
    const palmNormal = matApply(mW, [0, 0, 1]);
    const thumbSide = matApply(mW, [side, 0, 0]);
    return { shoulder, elbow, wrist, handTip, palmNormal, thumbSide };
  };
  const headMat = matMul(torsoMat, eulerToMat(pose.head ?? [0, 0, 0]));
  return {
    right: arm(-1, pose.rShoulder, pose.rElbow, pose.rWrist),
    left: arm(1, pose.lShoulder, pose.lElbow, pose.lWrist),
    headForward: matApply(headMat, [0, 0, 1]),
    headUp: matApply(headMat, [0, 1, 0]),
    chestForward: matApply(torsoMat, [0, 0, 1]),
  };
}

/* ------------------------------------------------------------------ */
/* Interpolación, suavizado y calidad                                  */
/* ------------------------------------------------------------------ */

const NUMERIC_ARRAY_KEYS = ['rs', 're', 'rw', 'ls', 'le', 'lw', 'hc', 'head', 'torso', 'rFingers', 'lFingers', 'rhDir', 'rhLat', 'lhDir', 'lhLat'];
const NUMERIC_KEYS = ['rv', 'lv', 'rSpread', 'lSpread'];

/** Mezcla dos frames normalizados (k = peso de `b`). Las claves ausentes en uno se toman del otro. */
export function blendFrames(a, b, k) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  const out = { ...(k < 0.5 ? a : b) };
  for (const key of NUMERIC_ARRAY_KEYS) {
    const va = a[key];
    const vb = b[key];
    if (Array.isArray(va) && Array.isArray(vb)) out[key] = va.map((v, i) => round3(lerp(v, vb[i] ?? v, k)));
    else if (Array.isArray(va) || Array.isArray(vb)) out[key] = (Array.isArray(vb) && k >= 0.5) || !Array.isArray(va) ? vb : va;
  }
  for (const key of NUMERIC_KEYS) {
    if (typeof a[key] === 'number' && typeof b[key] === 'number') out[key] = round3(lerp(a[key], b[key], k));
  }
  if (a.fx && b.fx) {
    out.fx = {};
    for (const key of Object.keys(b.fx)) out.fx[key] = round2(lerp(a.fx[key] ?? 0, b.fx[key], k));
  }
  return out;
}

/** Suavizado exponencial para el espejo en vivo (reduce el temblor del tracking). */
export function smoothFrame(prev, next, alpha = 0.55) {
  if (!prev) return next;
  if (!next) return prev;
  return blendFrames(prev, next, alpha);
}

/**
 * Interpola suavemente una secuencia de frames capturados para t en [0, 1].
 * Se interpolan las POSICIONES y luego se resuelve la IK (más fiel que interpolar ángulos).
 */
export function interpolatePoseFrames(frames, t) {
  if (!Array.isArray(frames) || !frames.length) return retargetPoseFrame(null);
  if (frames.length === 1) return retargetPoseFrame(frames[0]);
  const pos = clamp(t, 0, 1) * (frames.length - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(frames.length - 1, i0 + 1);
  return retargetPoseFrame(blendFrames(frames[i0], frames[i1], pos - i0));
}

/**
 * Evalúa la calidad de una captura de cámara para dar retroalimentación útil al docente.
 * Incluye cobertura por parte del cuerpo: manos, brazos/codos, torso y rostro.
 */
export function summarizeCaptureQuality(frames) {
  const count = Array.isArray(frames) ? frames.length : 0;
  if (count < 5) {
    return {
      ok: false,
      score: 0.2,
      frames: count,
      handRatio: 0,
      armRatio: 0,
      faceRatio: 0,
      feedback: 'La captura fue muy corta (menos de 5 cuadros). Probá grabar entre 1,5 y 3 segundos.',
    };
  }
  let handsDetected = 0;
  let armsDetected = 0;
  let faceDetected = 0;
  let motion = 0;
  for (let i = 0; i < count; i++) {
    const f = frames[i];
    if (f.rFingers || f.lFingers) handsDetected++;
    const armOk = (vis, w) => w && (vis == null || vis >= 0.35);
    if (armOk(f.rv, f.rw) || armOk(f.lv, f.lw)) armsDetected++;
    if (f.fx) faceDetected++;
    if (i > 0 && f.rw && frames[i - 1].rw) {
      motion += Math.hypot(f.rw[0] - frames[i - 1].rw[0], f.rw[1] - frames[i - 1].rw[1]);
    }
  }
  const handRatio = Math.round((handsDetected / count) * 100);
  const armRatio = Math.round((armsDetected / count) * 100);
  const faceRatio = Math.round((faceDetected / count) * 100);
  const ok = count >= 8;
  let feedback = handRatio >= 60
    ? `Excelente captura: ${count} cuadros y manos detectadas en el ${handRatio}% del tiempo.`
    : `Captura guardada (${count} cuadros), pero las manos se vieron poco (${handRatio}%). Si podés, alejate un paso y mejorá la luz.`;
  if (armRatio < 60) feedback += ' Los codos salieron de cuadro: encuadrate de la cintura para arriba.';
  if (faceRatio > 0) feedback += ` Rostro (expresión) captado en el ${faceRatio}%.`;

  return {
    ok,
    score: round3(clamp(0.35 + (handRatio / 100) * 0.4 + (armRatio / 100) * 0.1 + Math.min(0.15, motion * 0.1), 0, 1)),
    frames: count,
    handRatio,
    armRatio,
    faceRatio,
    feedback,
  };
}

/* ------------------------------------------------------------------ */
/* Diagnóstico legible ("¿qué está entendiendo el humanoide?")         */
/* ------------------------------------------------------------------ */
const FINGER_NAMES = ['pulgar', 'índice', 'medio', 'anular', 'meñique'];

/** Describe en grados y palabras lo que el humanoide interpreta de un frame. */
export function describePose(frame) {
  const pose = retargetPoseFrame(frame);
  const fk = forwardKinematics(pose);
  const armInfo = (side) => {
    const a = fk[side];
    const upper = vec.sub(a.elbow, a.shoulder);
    const fore = vec.sub(a.wrist, a.elbow);
    const tracked = pose.tracked[side];
    const wrist = side === 'right' ? pose.rWrist : pose.lWrist;
    return {
      tracked,
      elbowDeg: Math.round(vec.angle(upper, fore) * DEG),
      shoulderElevDeg: Math.round(vec.angle(upper, [0, -1, 0]) * DEG),
      wristFlexDeg: Math.round(wrist[0] * DEG),
      wristTwistDeg: Math.round(wrist[1] * DEG),
      handHeight: a.wrist[1] > 1.36 ? 'cabeza' : a.wrist[1] > 1.1 ? 'pecho' : a.wrist[1] > 0.85 ? 'cintura' : 'abajo',
    };
  };
  const fingers = (curls) => (Array.isArray(curls)
    ? curls.map((c, i) => ({ name: FINGER_NAMES[i], state: c < 0.45 ? 'extendido' : c < 0.95 ? 'semiflexionado' : 'cerrado', curl: c }))
    : null);
  const f = frame ?? {};
  return {
    right: { ...armInfo('right'), fingers: fingers(pose.rFingers), spread: pose.rSpread },
    left: { ...armInfo('left'), fingers: fingers(pose.lFingers), spread: pose.lSpread },
    torso: {
      leanDeg: Math.round(pose.torso[0] * DEG),
      twistDeg: Math.round(pose.torso[1] * DEG),
      tiltDeg: Math.round(pose.torso[2] * DEG),
    },
    head: {
      nodDeg: Math.round(pose.head[0] * DEG),
      turnDeg: Math.round(pose.head[1] * DEG),
      tiltDeg: Math.round(pose.head[2] * DEG),
    },
    face: f.fx ? { ...f.fx, label: classifyFace(f.fx) } : null,
    parts: {
      manos: Boolean(f.rFingers || f.lFingers),
      brazos: pose.tracked.right || pose.tracked.left,
      codos: pose.tracked.right || pose.tracked.left,
      munecas: Boolean(f.rhDir || f.lhDir),
      cuerpo: Array.isArray(f.torso),
      rostro: Boolean(f.fx) || Array.isArray(f.head),
    },
  };
}
