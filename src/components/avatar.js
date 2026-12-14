/**
 * Persona Virtual Señante 3D (Three.js, carga diferida).
 * Humanoide articulado de medio cuerpo con torso, cabeza expresiva (ojos con
 * parpadeo, cejas, boca), hombros, brazos, antebrazos, muñecas y 5 dedos
 * articulados por mano. Soporta:
 *  - Señas léxicas dinámicas con coarticulación suave (interpolación amortiguada)
 *  - Configuraciones de mano del alfabeto dactilológico (fallback)
 *  - Reproducción de secuencias .pose.json extraídas con scripts/extract_poses.py
 *  - Espejo en vivo desde cámara para entrenamiento guiado por personas sordas
 */
import { interpolatePoseFrames, retargetPoseFrame, RIG, WRIST_ORDER } from '../lib/poseRetarget.js';

const HANDSHAPES = {
  open:   [0.12, 0.08, 0.08, 0.08, 0.08],
  fist:   [0.75, 1.35, 1.40, 1.40, 1.40],
  point:  [0.85, 0.06, 1.35, 1.38, 1.38],
  peace:  [0.85, 0.06, 0.06, 1.35, 1.38],
  thumb:  [0.05, 1.35, 1.38, 1.38, 1.38],
  cup:    [0.35, 0.65, 0.68, 0.70, 0.72],
  pinch:  [0.55, 0.75, 0.80, 0.85, 0.85],
  flat:   [0.25, 0.05, 0.05, 0.05, 0.05],
  ok:     [0.65, 0.85, 0.12, 0.12, 0.12],
  lshape: [0.05, 0.05, 1.35, 1.38, 1.38],
  horns:  [0.85, 0.06, 1.35, 1.35, 0.06],
};

/** Mapeo aproximado de letras dactilológicas a configuraciones de mano + altura. */
const LETTER_HANDSHAPE = {
  a: 'thumb', b: 'flat', c: 'cup', ch: 'peace', d: 'point', e: 'cup',
  f: 'ok', g: 'point', h: 'peace', i: 'horns', j: 'horns', k: 'peace',
  l: 'lshape', m: 'fist', n: 'fist', ñ: 'fist', o: 'cup', p: 'peace',
  q: 'pinch', r: 'peace', s: 'fist', t: 'fist', u: 'peace', v1: 'peace',
  v2: 'peace', w: 'open', x: 'point', y: 'horns', z: 'point',
};

const REST_POSE = {
  torso: [0, 0, 0],
  head: [0, 0, 0],
  rShoulder: [0.18, 0.05, -0.14],
  rElbow: [-0.45, 0, 0.1],
  rWrist: [0, 0, 0],
  rHand: 'open',
  lShoulder: [0.18, -0.05, 0.14],
  lElbow: [-0.45, 0, -0.1],
  lWrist: [0, 0, 0],
  lHand: 'open',
  face: 'neutral',
};

/** Evaluador de trayectorias dinámicas para cada seña léxica (t en [0, 1]). */
function evalPreset(preset, t) {
  const s = Math.sin(t * Math.PI);
  const w2 = Math.sin(t * Math.PI * 2);
  const w3 = Math.sin(t * Math.PI * 3);
  const p = {
    head: [0, 0, 0],
    rShoulder: [...REST_POSE.rShoulder],
    rElbow: [...REST_POSE.rElbow],
    rWrist: [0, 0, 0],
    rHand: 'open',
    lShoulder: [...REST_POSE.lShoulder],
    lElbow: [...REST_POSE.lElbow],
    lWrist: [0, 0, 0],
    lHand: 'open',
    face: 'neutral',
  };

  switch (preset) {
    case 'wave':
      p.rShoulder = [-1.15, 0.15, -0.55];
      p.rElbow = [-1.25, 0.1, 0.25 + w3 * 0.28];
      p.rWrist = [0, 0, w3 * 0.35];
      p.rHand = 'open';
      p.head = [0.04, 0.05 * w2, 0.05];
      p.face = 'smile';
      break;
    case 'sunrise_greet':
      p.lShoulder = [-0.55, -0.3, 0.35];
      p.lElbow = [-1.2, 0, -0.4];
      p.lHand = 'flat';
      p.rShoulder = [-0.45 - 0.75 * s, 0.2, -0.3];
      p.rElbow = [-1.15 - 0.25 * s, 0.1, 0.2];
      p.rHand = 'open';
      p.face = 'smile';
      break;
    case 'afternoon_greet':
      p.rShoulder = [-0.95 + 0.35 * t, 0.1, -0.25];
      p.rElbow = [-1.5 + 0.55 * t, 0, 0.15];
      p.rHand = 'flat';
      p.face = 'smile';
      break;
    case 'night_close':
      p.rShoulder = [-0.75 + 0.25 * t, 0.35, -0.15];
      p.rElbow = [-1.15, 0, 0.35];
      p.lShoulder = [-0.75 + 0.25 * t, -0.35, 0.15];
      p.lElbow = [-1.15, 0, -0.35];
      p.rHand = 'flat';
      p.lHand = 'flat';
      p.head = [0.12 * s, 0, 0];
      p.face = 'smile';
      break;
    case 'question_open':
      p.rShoulder = [-0.65, 0.15, -0.45];
      p.rElbow = [-1.1, 0.3, 0.15 + w2 * 0.2];
      p.rWrist = [0, 0.7 + w2 * 0.3, 0];
      p.lShoulder = [-0.65, -0.15, 0.45];
      p.lElbow = [-1.1, -0.3, -0.15 - w2 * 0.2];
      p.lWrist = [0, -0.7 - w2 * 0.3, 0];
      p.head = [-0.08, 0.08 * w2, 0.06];
      p.face = 'question';
      break;
    case 'thanks':
      p.rShoulder = [-0.95 + 0.35 * s, 0.25, -0.1];
      p.rElbow = [-1.65 + 0.75 * s, 0, 0.2];
      p.rHand = 'flat';
      p.head = [0.12 * s, 0, 0];
      p.face = 'smile';
      break;
    case 'thanks_two':
      p.rShoulder = [-0.95 + 0.35 * s, 0.25, -0.12];
      p.rElbow = [-1.65 + 0.75 * s, 0, 0.22];
      p.lShoulder = [-0.95 + 0.35 * s, -0.25, 0.12];
      p.lElbow = [-1.65 + 0.75 * s, 0, -0.22];
      p.rHand = 'flat';
      p.lHand = 'flat';
      p.head = [0.15 * s, 0, 0];
      p.face = 'smile';
      break;
    case 'chest_circle':
      p.rShoulder = [-0.6 + 0.12 * Math.cos(t * Math.PI * 2), 0.35 + 0.1 * w2, -0.1];
      p.rElbow = [-1.45, 0.2, 0.45];
      p.rHand = 'flat';
      p.head = [0.06, 0, 0.05];
      p.face = 'polite';
      break;
    case 'apology':
      p.rShoulder = [-0.75, 0.35, -0.1];
      p.rElbow = [-1.5, 0.15, 0.35];
      p.rHand = 'fist';
      p.head = [0.18 * s, 0, 0.08];
      p.face = 'polite';
      break;
    case 'nod_yes':
      p.rShoulder = [-0.75, 0.1, -0.2];
      p.rElbow = [-1.3, 0, 0.1];
      p.rWrist = [0.35 * w2, 0, 0];
      p.rHand = 'fist';
      p.head = [0.22 * w2, 0, 0];
      p.face = 'smile';
      break;
    case 'shake_no':
      p.rShoulder = [-0.85, 0.1, -0.22];
      p.rElbow = [-1.35, 0, 0.1 + w3 * 0.18];
      p.rWrist = [0, 0, w3 * 0.28];
      p.rHand = 'point';
      p.head = [0, 0.24 * w2, 0];
      break;
    case 'thumbs_up':
      p.rShoulder = [-0.75, 0.1, -0.2];
      p.rElbow = [-1.25 - 0.15 * s, 0, 0.15];
      p.rHand = 'thumb';
      p.face = 'smile';
      break;
    case 'bad_down':
      p.rShoulder = [-0.75 + 0.3 * t, 0.15, -0.2];
      p.rElbow = [-1.3 + 0.4 * t, 0, 0.1];
      p.rWrist = [0.5 * t, 0.8 * t, 0];
      p.rHand = 'flat';
      p.head = [0.1, 0.1 * w2, 0];
      break;
    case 'point_self':
      p.rShoulder = [-0.65, 0.45, -0.08];
      p.rElbow = [-1.65, 0.2, 0.5];
      p.rHand = 'point';
      break;
    case 'point_forward':
      p.rShoulder = [-1.05, 0.05, -0.1];
      p.rElbow = [-0.45, 0, 0.05];
      p.rHand = 'point';
      break;
    case 'arc_group':
      p.rShoulder = [-0.8, 0.45 - 0.9 * t, -0.25];
      p.rElbow = [-1.25, 0, 0.2];
      p.rHand = 'point';
      p.face = 'smile';
      break;
    case 'name_sign':
      p.rShoulder = [-0.7, 0.22, -0.15];
      p.rElbow = [-1.3, 0, 0.25 + 0.12 * w2];
      p.lShoulder = [-0.65, -0.22, 0.15];
      p.lElbow = [-1.25, 0, -0.25];
      p.rHand = 'peace';
      p.lHand = 'peace';
      p.face = 'smile';
      break;
    case 'sign_rotate':
      p.rShoulder = [-0.75 + 0.18 * w2, 0.18, -0.25];
      p.rElbow = [-1.35 + 0.2 * Math.cos(t * Math.PI * 2), 0, 0.2];
      p.lShoulder = [-0.75 - 0.18 * w2, -0.18, 0.25];
      p.lElbow = [-1.35 - 0.2 * Math.cos(t * Math.PI * 2), 0, -0.2];
      p.rHand = 'open';
      p.lHand = 'open';
      p.face = 'smile';
      break;
    case 'ear_to_mouth':
      p.rShoulder = [-1.15 + 0.25 * t, 0.25 + 0.15 * t, -0.25];
      p.rElbow = [-1.75, 0, 0.35];
      p.rHand = 'point';
      break;
    case 'argentina_flag':
      p.rShoulder = [-0.85, 0.35 - 0.7 * t, -0.25];
      p.rElbow = [-1.2 + 0.2 * w3, 0, 0.15];
      p.rWrist = [0, 0, 0.25 * w3];
      p.rHand = 'flat';
      p.face = 'smile';
      break;
    case 'open_book':
      p.rShoulder = [-0.65, 0.3 - 0.35 * s, -0.2 - 0.2 * s];
      p.rElbow = [-1.15, 0.2, 0.1];
      p.lShoulder = [-0.65, -0.3 + 0.35 * s, 0.2 + 0.2 * s];
      p.lElbow = [-1.15, -0.2, -0.1];
      p.rHand = 'flat';
      p.lHand = 'flat';
      break;
    case 'gather_circle':
      p.rShoulder = [-0.7, 0.35 - 0.4 * s, -0.25 - 0.2 * s];
      p.rElbow = [-1.2, 0, 0.25];
      p.lShoulder = [-0.7, -0.35 + 0.4 * s, 0.25 + 0.2 * s];
      p.lElbow = [-1.2, 0, -0.25];
      p.rHand = 'cup';
      p.lHand = 'cup';
      p.face = 'smile';
      break;
    case 'palm_strike':
      p.lShoulder = [-0.6, -0.25, 0.2];
      p.lElbow = [-1.2, 0, -0.3];
      p.lHand = 'flat';
      p.rShoulder = [-0.95 + 0.35 * s, 0.25, -0.18];
      p.rElbow = [-1.35 + 0.2 * s, 0, 0.3];
      p.rHand = 'flat';
      break;
    case 'help_lift':
      p.lShoulder = [-0.55 - 0.25 * s, -0.22, 0.2];
      p.lElbow = [-1.15, 0, -0.25];
      p.lHand = 'flat';
      p.rShoulder = [-0.65 - 0.25 * s, 0.22, -0.2];
      p.rElbow = [-1.25, 0, 0.25];
      p.rHand = 'thumb';
      p.face = 'question';
      break;
    case 'cross_arm':
      p.lShoulder = [-0.45, -0.1, 0.2];
      p.lElbow = [-0.9, 0, -0.1];
      p.rShoulder = [-0.75 + 0.15 * w2, 0.55, -0.05];
      p.rElbow = [-1.45, 0, 0.35 + 0.15 * Math.cos(t * Math.PI * 2)];
      p.rHand = 'peace';
      break;
    case 'hands_clasp':
      p.rShoulder = [-0.65, 0.32, -0.12];
      p.rElbow = [-1.3, 0, 0.35];
      p.lShoulder = [-0.65, -0.32, 0.12];
      p.lElbow = [-1.3, 0, -0.35];
      p.rHand = 'cup';
      p.lHand = 'cup';
      p.face = 'smile';
      break;
    case 'house_roof':
      p.rShoulder = [-0.95 + 0.35 * t, 0.22 - 0.25 * t, -0.25 - 0.15 * t];
      p.rElbow = [-1.4 + 0.3 * t, 0, 0.35 - 0.35 * t];
      p.lShoulder = [-0.95 + 0.35 * t, -0.22 + 0.25 * t, 0.25 + 0.15 * t];
      p.lElbow = [-1.4 + 0.3 * t, 0, -0.35 + 0.35 * t];
      p.rHand = 'flat';
      p.lHand = 'flat';
      break;
    case 'clap_twice':
      p.rShoulder = [-0.65, 0.25 + 0.12 * Math.abs(w2), -0.2];
      p.rElbow = [-1.25, 0, 0.25];
      p.lShoulder = [-0.65, -0.25 - 0.12 * Math.abs(w2), 0.2];
      p.lElbow = [-1.25, 0, -0.25];
      p.rHand = 'flat';
      p.lHand = 'flat';
      break;
    case 'work_tap':
      p.lShoulder = [-0.6, -0.22, 0.2];
      p.lElbow = [-1.2, 0, -0.25];
      p.lHand = 'fist';
      p.rShoulder = [-0.75 + 0.18 * Math.abs(w2), 0.22, -0.2];
      p.rElbow = [-1.3, 0, 0.25];
      p.rHand = 'fist';
      break;
    case 'today_down':
      p.rShoulder = [-0.75 + 0.28 * s, 0.12, -0.25];
      p.rElbow = [-1.2 + 0.2 * s, 0, 0.1];
      p.lShoulder = [-0.75 + 0.28 * s, -0.12, 0.25];
      p.lElbow = [-1.2 + 0.2 * s, 0, -0.1];
      p.rHand = 'flat';
      p.lHand = 'flat';
      break;
    case 'future_arc':
      p.rShoulder = [-1.05, 0.2 - 0.15 * t, -0.2];
      p.rElbow = [-1.65 + 0.85 * t, 0, 0.2];
      p.rHand = 'flat';
      break;
    case 'past_back':
      p.rShoulder = [-1.25 - 0.2 * s, 0.15, -0.35];
      p.rElbow = [-1.6, 0, 0.25];
      p.rHand = 'flat';
      break;
    case 'drink_cup':
      p.rShoulder = [-1.05, 0.25, -0.15];
      p.rElbow = [-1.75, 0, 0.25];
      p.rWrist = [0.35 * s, 0, 0];
      p.rHand = 'cup';
      p.head = [-0.1 * s, 0, 0];
      break;
    case 'eat_mouth':
      p.rShoulder = [-0.95, 0.28, -0.15];
      p.rElbow = [-1.68 - 0.15 * Math.abs(w2), 0, 0.25];
      p.rHand = 'pinch';
      break;
    case 'pull_heart':
      p.rShoulder = [-0.7, 0.15 + 0.25 * s, -0.25 + 0.15 * s];
      p.rElbow = [-1.1 - 0.45 * s, 0, 0.3];
      p.lShoulder = [-0.7, -0.15 - 0.25 * s, 0.25 - 0.15 * s];
      p.lElbow = [-1.1 - 0.45 * s, 0, -0.3];
      p.rHand = 'cup';
      p.lHand = 'cup';
      p.face = 'smile';
      break;
    case 'think_forehead':
      p.rShoulder = [-1.25, 0.22, -0.25];
      p.rElbow = [-1.85, 0, 0.2];
      p.rHand = 'point';
      p.head = [0.08 * s, 0, 0];
      p.face = 'smile';
      break;
    case 'learn_head':
      p.lShoulder = [-0.55, -0.22, 0.2];
      p.lElbow = [-1.15, 0, -0.25];
      p.lHand = 'flat';
      p.rShoulder = [-0.65 - 0.6 * t, 0.25, -0.2];
      p.rElbow = [-1.25 - 0.55 * t, 0, 0.25];
      p.rHand = t < 0.5 ? 'open' : 'pinch';
      p.face = 'smile';
      break;
    case 'look_eyes':
      p.rShoulder = [-1.15 + 0.15 * t, 0.2, -0.15];
      p.rElbow = [-1.75 + 0.7 * t, 0, 0.2];
      p.rHand = 'peace';
      break;
    case 'go_forward':
      p.rShoulder = [-0.85 - 0.2 * t, 0.1, -0.2];
      p.rElbow = [-1.2 + 0.5 * t, 0, 0.1];
      p.lShoulder = [-0.85 - 0.2 * t, -0.1, 0.2];
      p.lElbow = [-1.2 + 0.5 * t, 0, -0.1];
      p.rHand = 'point';
      p.lHand = 'point';
      break;
    case 'come_here':
      p.rShoulder = [-0.9 + 0.25 * t, 0.15, -0.2];
      p.rElbow = [-0.75 - 0.7 * t, 0, 0.2];
      p.lShoulder = [-0.9 + 0.25 * t, -0.15, 0.2];
      p.lElbow = [-0.75 - 0.7 * t, 0, -0.2];
      p.rHand = 'point';
      p.lHand = 'point';
      p.face = 'smile';
      break;
    default:
      p.rShoulder = [-0.75, 0.2, -0.25];
      p.rElbow = [-1.3 + 0.15 * w2, 0, 0.2];
      p.rHand = 'open';
  }
  return p;
}

function evalLetterPose(key, t) {
  const hand = LETTER_HANDSHAPE[key] ?? 'open';
  const pulse = Math.sin(t * Math.PI) * 0.12;
  const nearFace = ['e', 'g', 'h', 'i', 'j', 's', 't', 'v2', 'y'].includes(key);
  const motion = ['ch', 'h', 'j', 'ñ', 'z'].includes(key);
  return {
    head: [0, 0.04, 0],
    rShoulder: [nearFace ? -1.08 : -0.82, 0.18 + (motion ? pulse * 1.4 : 0), -0.24],
    rElbow: [nearFace ? -1.62 : -1.32, 0, 0.18 + (motion ? Math.sin(t * Math.PI * 2) * 0.2 : 0)],
    rWrist: [0, motion ? Math.sin(t * Math.PI * 2) * 0.25 : 0, 0],
    rHand: hand,
    lShoulder: [...REST_POSE.lShoulder],
    lElbow: [...REST_POSE.lElbow],
    lWrist: [0, 0, 0],
    lHand: 'open',
    face: 'neutral',
  };
}

const lerp = (a, b, k) => a + (b - a) * k;

/** Separación de dedos por configuración (0 = juntos, 1 = abiertos). */
const HANDSHAPE_SPREAD = {
  open: 0.7, fist: 0, point: 0, peace: 0.85, thumb: 0, cup: 0.25, pinch: 0.1,
  flat: 0.05, ok: 0.5, lshape: 0.2, horns: 0.6,
};

/** Expresión facial gramatical (string) → blendshapes numéricos equivalentes. */
const FACE_PRESETS = {
  neutral: { brow: 0, frown: 0, jaw: 0, smile: 0.1, pucker: 0, puff: 0 },
  smile: { brow: 0.15, frown: 0, jaw: 0.1, smile: 0.75, pucker: 0, puff: 0 },
  question: { brow: 0.95, frown: 0, jaw: 0.15, smile: 0, pucker: 0, puff: 0 },
  polite: { brow: 0.25, frown: 0, jaw: 0, smile: 0.35, pucker: 0, puff: 0 },
  frown: { brow: 0, frown: 0.85, jaw: 0, smile: 0, pucker: 0.1, puff: 0 },
  open: { brow: 0.2, frown: 0, jaw: 0.7, smile: 0, pucker: 0, puff: 0 },
};

/**
 * Construye el humanoide articulado (sin renderer, testeable en Node con Three.js).
 * Jerarquía: root → spine (columna: torso, cuello, cabeza, hombros) → shoulder → elbow → wrist → dedos.
 * Las medidas coinciden con RIG de poseRetarget.js (verificado por tests).
 */
export function buildHumanoidRig(THREE) {
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b593, roughness: 0.58, metalness: 0.02 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: 0x1b4b7a, roughness: 0.72 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x23324a, roughness: 0.8 });
  const collarMat = new THREE.MeshStandardMaterial({ color: 0x3ba6dc, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x262120, roughness: 0.82 });
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 });
  const irisMat = new THREE.MeshStandardMaterial({ color: 0x1f2d3d, roughness: 0.2 });
  const lipMat = new THREE.MeshStandardMaterial({ color: 0xc27768, roughness: 0.5 });
  const mouthInnerMat = new THREE.MeshStandardMaterial({ color: 0x5a2024, roughness: 0.7 });

  const root = new THREE.Group();

  // Pelvis fija (ancla visual de la columna)
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.12, 8, 18), pantsMat);
  pelvis.position.set(0, 0.5, 0);
  pelvis.scale.set(1.3, 1, 0.78);
  root.add(pelvis);

  // Columna: todo el tronco superior rota desde la cintura
  const spine = new THREE.Group();
  spine.position.set(...RIG.spinePivot);
  root.add(spine);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.44, 10, 20), shirtMat);
  torso.position.set(0, 0.18, 0);
  torso.scale.set(1.18, 1, 0.72);
  spine.add(torso);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.028, 10, 24), collarMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.54, 0.01);
  spine.add(collar);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.14, 16), skinMat);
  neck.position.set(0, 0.6, 0);
  spine.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.set(...RIG.headPivot);
  spine.add(headPivot);

  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.165, 28, 24), skinMat);
  headMesh.scale.set(0.92, 1.08, 0.96);
  headMesh.position.set(0, 0.14, 0);
  headPivot.add(headMesh);

  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.174, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.48), hairMat);
  hairCap.scale.set(0.96, 1.04, 1.0);
  hairCap.position.set(0, 0.178, -0.018);
  headPivot.add(hairCap);

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 12), skinMat);
    ear.scale.set(0.55, 1, 0.75);
    ear.position.set(side * 0.152, 0.135, -0.01);
    headPivot.add(ear);
  }

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.048, 10), skinMat);
  nose.position.set(0, 0.125, 0.162);
  nose.rotation.x = Math.PI * 0.12;
  headPivot.add(nose);

  // Ojos (índice 0 = ojo derecho del personaje, 1 = izquierdo) y cejas expresivas
  const eyes = [];
  const brows = [];
  for (const side of [-1, 1]) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.056, 0.165, 0.138);
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.021, 12, 12), eyeWhiteMat);
    sclera.scale.set(1.1, 0.85, 0.6);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 10), irisMat);
    pupil.position.set(0, 0, 0.011);
    eyeGroup.add(sclera, pupil);
    headPivot.add(eyeGroup);
    eyes.push(eyeGroup);

    const brow = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.034, 4, 8), hairMat);
    brow.rotation.z = Math.PI / 2;
    brow.position.set(side * 0.056, 0.205, 0.145);
    brow.userData.side = side;
    headPivot.add(brow);
    brows.push(brow);
  }

  // Boca: labio (arco) + interior que se abre con la mandíbula
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0065, 8, 16, Math.PI), lipMat);
  mouth.position.set(0, 0.078, 0.148);
  mouth.rotation.z = Math.PI;
  headPivot.add(mouth);
  const mouthInner = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), mouthInnerMat);
  mouthInner.position.set(0, 0.072, 0.146);
  mouthInner.scale.set(1, 0.05, 0.4);
  headPivot.add(mouthInner);

  // Brazo + mano anatómica de 5 dedos
  const buildArm = (side) => {
    // side: -1 = brazo derecho del personaje (a la izquierda en pantalla), +1 = brazo izquierdo
    const shoulder = new THREE.Group();
    shoulder.position.set(side * RIG.shoulderOffset, RIG.shoulderHeight, 0);
    spine.add(shoulder);

    shoulder.add(new THREE.Mesh(new THREE.SphereGeometry(0.072, 14, 14), shirtMat));

    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.22, 8, 14), shirtMat);
    upperArm.position.set(0, -0.15, 0);
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -RIG.upperArm, 0);
    shoulder.add(elbow);
    elbow.add(new THREE.Mesh(new THREE.SphereGeometry(0.047, 12, 12), skinMat));

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.21, 8, 14), skinMat);
    forearm.position.set(0, -0.14, 0);
    elbow.add(forearm);

    const wrist = new THREE.Group();
    wrist.position.set(0, -RIG.forearm, 0);
    wrist.rotation.order = WRIST_ORDER;
    elbow.add(wrist);

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.095, 0.032), skinMat);
    palm.position.set(0, -0.048, 0);
    wrist.add(palm);
    // Marca sutil en la palma para distinguir palma/dorso
    const palmPad = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshStandardMaterial({ color: 0xf0c2a4, roughness: 0.6 }));
    palmPad.scale.set(1.2, 1, 0.25);
    palmPad.position.set(0, -0.05, 0.016);
    wrist.add(palmPad);

    const fingers = [];
    // 0 = pulgar, 1..4 = índice, medio, anular, meñique.
    // Con la palma hacia +Z, el pulgar queda del lado EXTERNO (side·X), como en una mano real.
    const specs = [
      { x: side * 0.052, y: -0.045, len: 0.048, r: 0.011, thumb: true },
      { x: side * 0.031, y: -0.095, len: 0.068, r: 0.0095 },
      { x: side * 0.008, y: -0.098, len: 0.074, r: 0.0095 },
      { x: -side * 0.015, y: -0.095, len: 0.068, r: 0.009 },
      { x: -side * 0.036, y: -0.090, len: 0.056, r: 0.0085 },
    ];
    for (const sp of specs) {
      const base = new THREE.Group();
      base.position.set(sp.x, sp.y, 0.004);
      if (sp.thumb) base.rotation.z = side * 0.55;
      const p1 = new THREE.Mesh(new THREE.CapsuleGeometry(sp.r, sp.len * 0.5, 4, 8), skinMat);
      p1.position.set(0, -sp.len * 0.35, 0);
      base.add(p1);

      const tip = new THREE.Group();
      tip.position.set(0, -sp.len * 0.62, 0);
      const p2 = new THREE.Mesh(new THREE.CapsuleGeometry(sp.r * 0.88, sp.len * 0.38, 4, 8), skinMat);
      p2.position.set(0, -sp.len * 0.24, 0);
      tip.add(p2);
      base.add(tip);

      wrist.add(base);
      fingers.push({ base, tip, thumb: Boolean(sp.thumb) });
    }
    return { side, shoulder, elbow, wrist, fingers };
  };

  const rightArm = buildArm(-1);
  const leftArm = buildArm(1);

  return {
    root, spine, headPivot, eyes, brows, mouth, mouthInner, rightArm, leftArm,
    faceState: { brow: 0, frown: 0, jaw: 0, smile: 0.1, pucker: 0, puff: 0 },
    _e: new THREE.Euler(),
    _q: new THREE.Quaternion(),
  };
}

function rotateTowards(rig, obj, e, k, order = 'XYZ') {
  if (!e) return;
  rig._e.set(e[0] ?? 0, e[1] ?? 0, e[2] ?? 0, order);
  rig._q.setFromEuler(rig._e);
  if (k >= 1) obj.quaternion.copy(rig._q);
  else obj.quaternion.slerp(rig._q, k);
}

/**
 * Aplica una pose (ángulos articulares) al rig con suavizado `k` en [0..1] (1 = inmediato).
 * Usa interpolación esférica de cuaterniones para evitar saltos de Euler.
 */
export function applyPoseToRig(rig, pose, k = 1) {
  rotateTowards(rig, rig.spine, pose.torso ?? [0, 0, 0], k);
  rotateTowards(rig, rig.headPivot, pose.head ?? [0, 0, 0], k);

  const applyArm = (arm, sh, el, wr, handKey, fingerCurls, spreadVal) => {
    rotateTowards(rig, arm.shoulder, sh, k);
    rotateTowards(rig, arm.elbow, el, k);
    rotateTowards(rig, arm.wrist, wr ?? [0, 0, 0], k, WRIST_ORDER);

    const curls = Array.isArray(fingerCurls) ? fingerCurls : (HANDSHAPES[handKey] ?? HANDSHAPES.open);
    const spread = typeof spreadVal === 'number' ? spreadVal : (HANDSHAPE_SPREAD[handKey] ?? 0.2);
    const s = arm.side;
    const splay = [0, s * 0.26, s * 0.08, -s * 0.08, -s * 0.24];
    arm.fingers.forEach((f, idx) => {
      const c = curls[idx] ?? 0.1;
      if (f.thumb) {
        // El pulgar se cierra cruzando la palma (hacia adentro y hacia la palma)
        f.base.rotation.x = lerp(f.base.rotation.x, -c * 0.55, k);
        f.base.rotation.z = lerp(f.base.rotation.z, s * (0.6 - c * 0.45), k);
        f.tip.rotation.x = lerp(f.tip.rotation.x, -c * 0.6, k);
      } else {
        f.base.rotation.x = lerp(f.base.rotation.x, -c * 0.78, k);
        f.base.rotation.z = lerp(f.base.rotation.z, splay[idx] * spread * Math.max(0, 1 - c * 0.6), k);
        f.tip.rotation.x = lerp(f.tip.rotation.x, -c * 0.7, k);
      }
    });
  };

  applyArm(rig.rightArm, pose.rShoulder, pose.rElbow, pose.rWrist, pose.rHand, pose.rFingers, pose.rSpread);
  applyArm(rig.leftArm, pose.lShoulder, pose.lElbow, pose.lWrist, pose.lHand, pose.lFingers, pose.lSpread);

  // Rostro: blendshapes capturados (cámara) o expresión gramatical del preset
  const target = pose.faceBs ?? FACE_PRESETS[pose.face] ?? FACE_PRESETS.neutral;
  const fs = rig.faceState;
  for (const key of Object.keys(fs)) fs[key] = lerp(fs[key], target[key] ?? 0, k);

  rig.brows.forEach((b) => {
    const side = b.userData.side;
    b.position.y = 0.205 + fs.brow * 0.02 - fs.frown * 0.008;
    // Ceño: extremo interno hacia abajo; pregunta: cejas arqueadas
    b.rotation.z = Math.PI / 2 + side * (fs.frown * 0.35 - fs.brow * 0.12);
  });
  const smile = fs.smile - fs.frown * 0.6;
  rig.mouth.rotation.z = smile >= -0.05 ? Math.PI : 0; // arco hacia arriba = sonrisa, invertido = enojo/tristeza
  rig.mouth.scale.x = 0.85 + Math.abs(smile) * 0.4 - fs.pucker * 0.35;
  rig.mouth.scale.y = 0.45 + Math.abs(smile) * 0.8;
  rig.mouth.position.y = 0.078 - fs.jaw * 0.012;
  rig.mouthInner.scale.y = 0.05 + fs.jaw * 0.85;
  rig.mouthInner.scale.x = 1 - fs.pucker * 0.4;

  if (pose.faceBs && (pose.faceBs.blinkL != null || pose.faceBs.blinkR != null)) {
    // Parpadeo capturado: ojo izquierdo de la persona → ojo izquierdo del humanoide
    rig.eyes[1].scale.y = Math.max(0.08, 1 - (pose.faceBs.blinkL ?? 0));
    rig.eyes[0].scale.y = Math.max(0.08, 1 - (pose.faceBs.blinkR ?? 0));
    rig.capturedBlink = true;
  } else {
    rig.capturedBlink = false;
  }
}

export class HumanoidAvatar {
  constructor(container) {
    this.container = container;
    this.initialized = false;
    this.failed = false;
    this.disposed = false;
    this.raf = null;
    this.THREE = null;
    this.rig = null;
    this.activeClip = null;
    this.clipElapsed = 0;
    this.speed = 1;
    this.orbitYaw = 0;
    this.blinkTimer = 0;
    this.nextBlink = 2.6;
    this.lastPose = null;
  }

  async init() {
    if (this.initialized || this.failed) return !this.failed;
    try {
      const THREE = await import('three');
      this.THREE = THREE;
      this.#buildScene(THREE);
      this.initialized = true;
      this.#startLoop();
      return true;
    } catch (err) {
      this.failed = true;
      this.container.innerHTML = `<div class="avatar-fallback">No se pudo iniciar WebGL para el avatar 3D (${String(err?.message ?? 'sin soporte')}).</div>`;
      return false;
    }
  }

  #buildScene(THREE) {
    const w = this.container.clientWidth || 360;
    const h = this.container.clientHeight || 340;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 30);
    camera.position.set(0, 1.3, 2.55);
    camera.lookAt(0, 1.12, 0);

    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    // En celulares se limita la densidad de píxeles para cuidar batería y fluidez
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.container.innerHTML = '';
    this.container.appendChild(renderer.domElement);

    // Iluminación cálida de estudio (3 puntos)
    scene.add(new THREE.HemisphereLight(0xf8fbff, 0xd9cbb8, 1.15));
    const key = new THREE.DirectionalLight(0xfff9f0, 1.35);
    key.position.set(1.8, 2.8, 2.6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x7cc8f8, 0.7);
    rim.position.set(-2.2, 1.8, -1.6);
    scene.add(rim);

    const rig = buildHumanoidRig(THREE);
    scene.add(rig.root);

    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.rig = rig;

    // Rotación interactiva suave al arrastrar (mouse o dedo)
    let dragging = false;
    let startX = 0;
    let startYaw = 0;
    const dom = renderer.domElement;
    dom.style.cursor = 'grab';
    dom.style.touchAction = 'pan-y';
    dom.addEventListener('pointerdown', (e) => {
      dragging = true;
      startX = e.clientX;
      startYaw = this.orbitYaw;
      dom.style.cursor = 'grabbing';
      dom.setPointerCapture?.(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.orbitYaw = Math.max(-0.85, Math.min(0.85, startYaw + (e.clientX - startX) * 0.008));
    });
    const endDrag = () => { dragging = false; dom.style.cursor = 'grab'; };
    dom.addEventListener('pointerup', endDrag);
    dom.addEventListener('pointercancel', endDrag);
    dom.addEventListener('dblclick', () => { this.orbitYaw = 0; });

    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(this.container);
    }
  }

  resize() {
    if (!this.renderer || !this.camera) return;
    const w = this.container.clientWidth || 360;
    const h = this.container.clientHeight || 340;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  setSpeed(lps) {
    this.speed = Math.max(0.5, lps / 1.25);
  }

  playStep(item) {
    this.liveFrame = null;
    this.clipElapsed = 0;
    if (!item || item.type === 'pause' || item.type === 'raw') {
      this.activeClip = null;
      return;
    }
    if (item.type === 'lexical') {
      const av = item.entry?.avatar ?? {};
      this.activeClip = {
        kind: av.poseFrames?.length ? 'frames' : 'preset',
        preset: av.preset ?? 'sign_rotate',
        frames: av.poseFrames,
        face: av.face ?? 'neutral',
        duration: av.duration ?? 1.5,
      };
    } else if (item.type === 'sign') {
      this.activeClip = {
        kind: 'letter',
        key: item.key,
        duration: 0.85,
      };
    }
  }

  /** Permite que el humanoide imite en tiempo real un frame capturado por la cámara del docente. */
  previewLiveFrame(frame) {
    this.activeClip = null;
    this.liveFrame = frame ?? null;
  }

  /** Reproduce directamente una secuencia de frames capturados (para verificación del docente). */
  playPoseFrames(frames, duration = 1.8) {
    this.liveFrame = null;
    this.clipElapsed = 0;
    if (!Array.isArray(frames) || !frames.length) {
      this.activeClip = null;
      return;
    }
    this.activeClip = { kind: 'frames', frames, duration: Math.max(0.5, duration) };
  }

  /** Última pose aplicada (para diagnóstico/pruebas). */
  getCurrentPose() {
    return this.lastPose;
  }

  #startLoop() {
    let last = performance.now();
    const tick = (now) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      let pose = REST_POSE;
      if (this.liveFrame) {
        pose = retargetPoseFrame(this.liveFrame);
      } else if (this.activeClip) {
        this.clipElapsed += dt * this.speed;
        const t = Math.min(1, this.clipElapsed / Math.max(0.3, this.activeClip.duration));
        if (this.activeClip.kind === 'frames') pose = interpolatePoseFrames(this.activeClip.frames, t);
        else if (this.activeClip.kind === 'letter') pose = evalLetterPose(this.activeClip.key, t);
        else pose = evalPreset(this.activeClip.preset, t);
      } else {
        // Respiración suave en reposo (hombros y columna)
        const breath = Math.sin(now * 0.0018) * 0.025;
        pose = {
          ...REST_POSE,
          torso: [breath * 0.4, 0, 0],
          rShoulder: [0.18 + breath, 0.05, -0.14],
          lShoulder: [0.18 + breath, -0.05, 0.14],
        };
      }

      this.lastPose = pose;
      applyPoseToRig(this.rig, pose, Math.min(1, dt * 13));
      this.rig.root.rotation.y = lerp(this.rig.root.rotation.y, this.orbitYaw, Math.min(1, dt * 8));

      // Parpadeo natural (si la cámara no está aportando el parpadeo real)
      if (!this.rig.capturedBlink) {
        this.blinkTimer += dt;
        if (this.blinkTimer >= this.nextBlink) {
          const phase = (this.blinkTimer - this.nextBlink) / 0.14;
          const scaleY = phase < 0.5 ? 1 - phase * 1.9 : (phase - 0.5) * 1.9;
          this.rig.eyes.forEach((e) => { e.scale.y = Math.max(0.08, Math.min(1, scaleY)); });
          if (phase >= 1) {
            this.rig.eyes.forEach((e) => { e.scale.y = 1; });
            this.blinkTimer = 0;
            this.nextBlink = 2.2 + Math.random() * 2.8;
          }
        }
      }

      this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(tick);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.renderer?.dispose();
  }
}

export const AVATAR_PRESETS = [
  { id: 'wave', label: 'Saludo (mano abierta)' },
  { id: 'sunrise_greet', label: 'Saludo ascendente (buen día)' },
  { id: 'thanks', label: 'Agradecimiento (mentón hacia afuera)' },
  { id: 'chest_circle', label: 'Circular en pecho (por favor)' },
  { id: 'question_open', label: 'Pregunta (dos manos abiertas)' },
  { id: 'nod_yes', label: 'Afirmación (sí)' },
  { id: 'shake_no', label: 'Negación (no)' },
  { id: 'point_self', label: 'Señalar al pecho (yo)' },
  { id: 'point_forward', label: 'Señalar al frente (vos)' },
  { id: 'sign_rotate', label: 'Rotación alternada (señas / LSA)' },
  { id: 'gather_circle', label: 'Círculo reunido (comunidad / familia)' },
  { id: 'help_lift', label: 'Elevación con apoyo (ayuda)' },
  { id: 'house_roof', label: 'Techo a dos aguas (casa)' },
  { id: 'drink_cup', label: 'Llevar a los labios (agua)' },
  { id: 'eat_mouth', label: 'Dedos hacia la boca (comer)' },
  { id: 'think_forehead', label: 'Sien / frente (entender)' },
];
