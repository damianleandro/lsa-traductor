/**
 * Generador de landmarks sintéticos con la MISMA forma que entrega MediaPipe
 * (PoseLandmarker 33 puntos + HandLandmarker 21 puntos, coordenadas de imagen sin espejar).
 * Permite construir señas con ángulos conocidos (codo a 90°, brazo arriba, torso girado,
 * palma hacia arriba, puño, V…) y verificar que el humanoide los reproduce.
 */
import { eulerToMat, matApply, matMul, vec } from '../poseRetarget.js';

const IMG_SCALE = 0.2; // ancho de hombros en la imagen (20 % del ancho)
const CX = 0.5;
const CY = 0.45;

/** Espacio del avatar (unidades = ancho de hombros) → landmark de imagen. */
function toImage(v, aspect = 1, visibility = 0.99) {
  return {
    x: CX + v[0] * IMG_SCALE,
    y: (CY - v[1] * IMG_SCALE) / aspect,
    z: -v[2] * IMG_SCALE,
    visibility,
  };
}

/** Matriz de rotación cuyas columnas llevan (0,-1,0) a `dir` y (0,0,1) a `palm` (ortogonalizada). */
export function handBasis(dir, palm) {
  const hy = vec.norm(vec.scale(dir, -1));
  let hz = vec.norm(vec.sub(palm, vec.scale(hy, vec.dot(palm, hy))));
  const hx = vec.cross(hy, hz);
  hz = vec.cross(hx, hy);
  return [
    [hx[0], hy[0], hz[0]],
    [hx[1], hy[1], hz[1]],
    [hx[2], hy[2], hz[2]],
  ];
}

/**
 * Mano sintética (21 puntos, espacio avatar). `curls` = ángulo por articulación de cada dedo
 * [pulgar, índice, medio, anular, meñique] en radianes; `spread` separa los dedos (rad).
 */
export function buildHandPoints(wrist, basis, side, curls = [0.1, 0.05, 0.05, 0.05, 0.05], spread = 0.05, size = 0.45) {
  const pts = new Array(21);
  const L = (v) => vec.add(wrist, matApply(basis, vec.scale(v, size)));
  pts[0] = L([0, 0, 0]);

  const chain = (startIdx, base, splay, joint, lens, thumb = false) => {
    let pos = base;
    pts[startIdx] = L(pos);
    let phi = 0;
    for (let k = 0; k < 3; k++) {
      phi += joint;
      const dir = thumb
        ? vec.norm([side * Math.cos(phi) * 0.75, -0.65 * Math.cos(phi), Math.sin(phi)])
        : [Math.sin(splay) * Math.cos(phi), -Math.cos(splay) * Math.cos(phi), Math.sin(phi)];
      pos = vec.add(pos, vec.scale(dir, lens[k]));
      pts[startIdx + k + 1] = L(pos);
    }
  };
  // Pulgar: CMC(1) → MCP(2) → IP(3) → punta(4), del lado del pulgar (side*X)
  chain(1, [side * 0.025, -0.02, 0.01], 0, curls[0], [0.035, 0.03, 0.025], true);
  // Dedos: MCP en la palma, del lado del pulgar (índice) al meñique
  const xs = [side * 0.03, side * 0.01, -side * 0.01, -side * 0.03];
  const splays = [side * spread, side * spread * 0.33, -side * spread * 0.33, -side * spread];
  const lens = [[0.04, 0.025, 0.02], [0.045, 0.028, 0.022], [0.042, 0.026, 0.02], [0.034, 0.02, 0.018]];
  [5, 9, 13, 17].forEach((idx, i) => chain(idx, [xs[i], -0.09, 0], splays[i], curls[i + 1], lens[i]));
  return pts;
}

/**
 * Construye una pose completa.
 * @param {object} o
 * @param {number[]} [o.torso] Euler XYZ del torso
 * @param {number[]} [o.head] Euler XYZ de la cabeza RELATIVA al torso
 * @param {number[]} o.rUpper dirección del brazo superior derecho (espacio local del torso)
 * @param {number[]} o.rFore dirección del antebrazo derecho (local del torso)
 * @param {number[]} o.lUpper / o.lFore idem izquierdo
 * @param {object} [o.rHand] { dir, palm, curls, spread } en espacio local del torso
 * @param {object} [o.lHand]
 * @param {boolean} [o.hips] incluir caderas visibles
 * @param {number} [o.aspect] alto/ancho de imagen
 */
export function buildPose(o = {}) {
  const aspect = o.aspect ?? 1;
  const T = eulerToMat(o.torso ?? [0, 0, 0]);
  const W = (v) => matApply(T, v);
  const lm = Array.from({ length: 33 }, () => toImage([0, -2, 0], aspect, 0.05));

  const rsP = W([-0.5, 0, 0]);
  const lsP = W([0.5, 0, 0]);
  const arm = (shP, upper, fore) => {
    const el = vec.add(shP, vec.scale(W(vec.norm(upper)), 0.62));
    const wr = vec.add(el, vec.scale(W(vec.norm(fore)), 0.58));
    return { el, wr };
  };
  const r = arm(rsP, o.rUpper ?? [0, -1, 0], o.rFore ?? [0, -1, 0]);
  const l = arm(lsP, o.lUpper ?? [0, -1, 0], o.lFore ?? [0, -1, 0]);

  lm[12] = toImage(rsP, aspect);
  lm[11] = toImage(lsP, aspect);
  lm[14] = toImage(r.el, aspect, o.rVis ?? 0.99);
  lm[16] = toImage(r.wr, aspect, o.rVis ?? 0.99);
  lm[13] = toImage(l.el, aspect, o.lVis ?? 0.99);
  lm[15] = toImage(l.wr, aspect, o.lVis ?? 0.99);

  // Cabeza
  const H = matMul(T, eulerToMat(o.head ?? [0, 0, 0]));
  const hc = W([0, 0.95, 0]);
  const HP = (v) => vec.add(hc, matApply(H, v));
  lm[0] = toImage(HP([0, -0.02, 0.32]), aspect);
  lm[2] = toImage(HP([0.12, 0.08, 0.26]), aspect);  // ojo izq
  lm[5] = toImage(HP([-0.12, 0.08, 0.26]), aspect); // ojo der
  lm[7] = toImage(HP([0.3, 0.04, 0]), aspect);      // oreja izq
  lm[8] = toImage(HP([-0.3, 0.04, 0]), aspect);     // oreja der
  lm[9] = toImage(HP([0.08, -0.18, 0.25]), aspect); // boca izq
  lm[10] = toImage(HP([-0.08, -0.18, 0.25]), aspect);

  if (o.hips) {
    lm[23] = toImage(W([0.38, -1.35, 0]), aspect);
    lm[24] = toImage(W([-0.38, -1.35, 0]), aspect);
  }

  const handLm = (spec, wrist, side) => {
    if (!spec) return null;
    const basis = matMul(T, handBasis(spec.dir, spec.palm));
    return buildHandPoints(wrist, basis, side, spec.curls, spec.spread).map((p) => toImage(p, aspect));
  };

  return {
    pose: lm,
    rightHand: handLm(o.rHand, r.wr, -1),
    leftHand: handLm(o.lHand, l.wr, 1),
    world: { rs: rsP, ls: lsP, re: r.el, rw: r.wr, le: l.el, lw: l.wr, T },
  };
}

/** Dirección unitaria desde ángulos esféricos cómodos (grados). */
export function dirFromAngles(elevDeg, azimDeg) {
  // elev 0 = abajo, 90 = horizontal, 180 = arriba; azim 0 = adelante (+Z), 90 = +X
  const e = (elevDeg * Math.PI) / 180;
  const a = (azimDeg * Math.PI) / 180;
  const horiz = Math.sin(e);
  return [horiz * Math.sin(a), -Math.cos(e), horiz * Math.cos(a)];
}
