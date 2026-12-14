/**
 * Prueba biomecánica del humanoide: genera señas sintéticas con ángulos conocidos (con la
 * misma forma de datos que MediaPipe), las pasa por todo el pipeline
 * (normalizeLandmarks → retargetPoseFrame → forwardKinematics) y verifica que el humanoide
 * reproduce manos, muñecas, codos, brazos, torso, cabeza y rostro.
 */
import { describe, it, expect } from 'vitest';
import {
  normalizeLandmarks,
  retargetPoseFrame,
  forwardKinematics,
  interpolatePoseFrames,
  smoothFrame,
  extractFingerCurls,
  extractFingerSpread,
  extractFaceMetrics,
  classifyFace,
  assignHands,
  summarizeCaptureQuality,
  describePose,
  solveArmIK,
  eulerToMat,
  matToEuler,
  matApply,
  vec,
} from './poseRetarget.js';
import { buildPose, dirFromAngles } from './testing/synthPose.js';

const DEG = Math.PI / 180;
const angleDeg = (a, b) => vec.angle(a, b) / DEG;

/** Corre el pipeline completo y devuelve direcciones del humanoide en espacio mundo. */
function run(spec) {
  const synth = buildPose(spec);
  const frame = normalizeLandmarks(synth.pose, synth.rightHand, synth.leftHand, { aspect: spec.aspect ?? 1 });
  const pose = retargetPoseFrame(frame);
  const fk = forwardKinematics(pose);
  return { synth, frame, pose, fk };
}

function worldDirs(synth) {
  const w = synth.world;
  return {
    rUpper: vec.sub(w.re, w.rs), rFore: vec.sub(w.rw, w.re),
    lUpper: vec.sub(w.le, w.ls), lFore: vec.sub(w.lw, w.le),
  };
}

function armDirs(fk) {
  return {
    rUpper: vec.sub(fk.right.elbow, fk.right.shoulder), rFore: vec.sub(fk.right.wrist, fk.right.elbow),
    lUpper: vec.sub(fk.left.elbow, fk.left.shoulder), lFore: vec.sub(fk.left.wrist, fk.left.elbow),
  };
}

// PRNG determinista para pruebas de propiedad reproducibles
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('Álgebra de rotaciones (consistente con Three.js Euler XYZ)', () => {
  it('eulerToMat y matToEuler son inversas', () => {
    const rand = rng(7);
    for (let i = 0; i < 200; i++) {
      const e = [(rand() - 0.5) * 3, (rand() - 0.5) * 2.8, (rand() - 0.5) * 3];
      const back = matToEuler(eulerToMat(e));
      const v = [0.3, -0.8, 0.5];
      const a = matApply(eulerToMat(e), v);
      const b = matApply(eulerToMat(back), v);
      expect(angleDeg(a, b)).toBeLessThan(0.01);
    }
  });

  it('IK de 2 huesos: reproduce cualquier dirección de brazo y antebrazo', () => {
    const rand = rng(42);
    for (let i = 0; i < 400; i++) {
      const u = vec.norm([rand() - 0.5, rand() - 0.5, rand() - 0.5]);
      const f = vec.norm([rand() - 0.5, rand() - 0.5, rand() - 0.5]);
      if (vec.angle(u, f) > 2.5) continue; // fuera del rango anatómico del codo
      const ik = solveArmIK(u, f);
      const sm = eulerToMat(ik.shoulder);
      const upper = matApply(sm, [0, -1, 0]);
      const fore = matApply(ik.forearmMat, [0, -1, 0]);
      expect(angleDeg(upper, u)).toBeLessThan(0.5);
      expect(angleDeg(fore, f)).toBeLessThan(0.5);
    }
  });
});

describe('Brazos y codos (pipeline completo cámara → humanoide)', () => {
  it('reposo: brazos abajo y codos casi rectos', () => {
    const { fk } = run({});
    const d = armDirs(fk);
    expect(angleDeg(d.rUpper, [0, -1, 0])).toBeLessThan(2);
    expect(angleDeg(d.rFore, [0, -1, 0])).toBeLessThan(2);
    expect(angleDeg(d.lUpper, [0, -1, 0])).toBeLessThan(2);
  });

  it('codo a 90° con antebrazo hacia adelante (posición neutra de señado)', () => {
    const { pose, fk } = run({ rUpper: [0, -1, 0], rFore: [0, 0, 1], lUpper: [0, -1, 0], lFore: [0, 0, 1] });
    expect(Math.abs(pose.rElbow[0])).toBeCloseTo(Math.PI / 2, 1);
    expect(Math.abs(pose.lElbow[0])).toBeCloseTo(Math.PI / 2, 1);
    const d = armDirs(fk);
    expect(angleDeg(d.rFore, [0, 0, 1])).toBeLessThan(3);
    expect(angleDeg(d.lFore, [0, 0, 1])).toBeLessThan(3);
  });

  it('la flexión del codo crece de forma monótona de 0° a 140°', () => {
    let prev = -1;
    for (let deg = 0; deg <= 140; deg += 10) {
      const fore = [0, -Math.cos(deg * DEG), Math.sin(deg * DEG)];
      const { pose } = run({ rUpper: [0, -1, 0], rFore: fore });
      const bend = -pose.rElbow[0];
      expect(bend).toBeGreaterThan(prev);
      expect(Math.abs(bend / DEG - deg)).toBeLessThan(3);
      prev = bend;
    }
  });

  it('brazo levantado lateralmente (abducción 90°) y por encima de la cabeza', () => {
    const side = run({ rUpper: [-1, 0, 0], rFore: [-1, 0, 0], lUpper: [1, 0, 0], lFore: [1, 0, 0] });
    const ds = armDirs(side.fk);
    expect(angleDeg(ds.rUpper, [-1, 0, 0])).toBeLessThan(3);
    expect(angleDeg(ds.lUpper, [1, 0, 0])).toBeLessThan(3);

    const up = run({ rUpper: [0, 1, 0.05], rFore: [0, 1, 0.1] });
    const du = armDirs(up.fk);
    expect(angleDeg(du.rUpper, [0, 1, 0.05])).toBeLessThan(3);
    expect(up.fk.right.wrist[1]).toBeGreaterThan(up.fk.right.shoulder[1] + 0.4);
  });

  it('mano al mentón (seña cercana al rostro): codo flexionado y muñeca a la altura de la cabeza', () => {
    const { fk, pose } = run({ rUpper: dirFromAngles(35, 25), rFore: vec.norm([0.55, 0.75, 0.35]) });
    expect(-pose.rElbow[0]).toBeGreaterThan(1.8);
    expect(describePose(buildPoseFrame({ rUpper: dirFromAngles(35, 25), rFore: vec.norm([0.55, 0.75, 0.35]) })).right.handHeight)
      .toMatch(/cabeza|pecho/);
    expect(fk.right.wrist[1]).toBeGreaterThan(fk.right.shoulder[1] - 0.05);
  });

  it('propiedad: 150 poses aleatorias de ambos brazos se reproducen con error < 4°', () => {
    const rand = rng(2026);
    let tested = 0;
    for (let i = 0; i < 300 && tested < 150; i++) {
      const rUpper = dirFromAngles(rand() * 170, -150 + rand() * 210);
      const rFore = vec.norm([rand() - 0.5, rand() - 0.3, rand() - 0.2]);
      const lUpper = dirFromAngles(rand() * 170, -60 + rand() * 210);
      const lFore = vec.norm([rand() - 0.5, rand() - 0.3, rand() - 0.2]);
      if (vec.angle(rUpper, rFore) > 2.45 || vec.angle(lUpper, lFore) > 2.45) continue;
      const { synth, fk } = run({ rUpper, rFore, lUpper, lFore });
      const want = worldDirs(synth);
      const got = armDirs(fk);
      for (const k of ['rUpper', 'rFore', 'lUpper', 'lFore']) {
        expect(angleDeg(got[k], want[k])).toBeLessThan(4);
      }
      tested++;
    }
    expect(tested).toBe(150);
  });

  it('corrige la relación de aspecto del video (640×480) sin deformar los ángulos', () => {
    const spec = { rUpper: dirFromAngles(60, -40), rFore: vec.norm([0.3, 0.6, 0.7]) };
    const square = run({ ...spec, aspect: 1 });
    const wide = run({ ...spec, aspect: 0.75 });
    const a = armDirs(square.fk);
    const b = armDirs(wide.fk);
    expect(angleDeg(a.rUpper, b.rUpper)).toBeLessThan(1);
    expect(angleDeg(a.rFore, b.rFore)).toBeLessThan(1);
  });

  it('brazo fuera de cuadro (baja visibilidad) → vuelve a reposo y se reporta', () => {
    const { pose } = run({ rUpper: [-1, 0, 0], rFore: [-1, 0, 0], rVis: 0.1 });
    expect(pose.tracked.right).toBe(false);
    expect(pose.rShoulder).toEqual([0.18, 0.05, -0.14]);
    expect(pose.tracked.left).toBe(true);
  });
});

describe('Cuerpo (torso) y cabeza', () => {
  it('inclinación lateral y giro del torso se detectan con el signo correcto', () => {
    const tilt = run({ torso: [0, 0, 0.25] });
    expect(tilt.pose.torso[2]).toBeCloseTo(0.25, 1);
    const twist = run({ torso: [0, 0.4, 0] });
    expect(twist.pose.torso[1]).toBeCloseTo(0.4, 1);
  });

  it('inclinación hacia adelante cuando las caderas están en cuadro', () => {
    const lean = run({ torso: [0.3, 0, 0], hips: true });
    expect(lean.pose.torso[0]).toBeCloseTo(0.3, 1);
    expect(lean.fk.chestForward[1]).toBeLessThan(-0.2); // el pecho mira hacia abajo/adelante
  });

  it('con el torso girado, los brazos siguen apuntando a donde apunta la persona', () => {
    const { synth, fk } = run({ torso: [0.15, 0.35, -0.12], hips: true, rUpper: dirFromAngles(70, -20), rFore: [0.2, 0.5, 0.84], lUpper: [0, -1, 0], lFore: [0, 0, 1] });
    const want = worldDirs(synth);
    const got = armDirs(fk);
    for (const k of ['rUpper', 'rFore', 'lUpper', 'lFore']) expect(angleDeg(got[k], want[k])).toBeLessThan(4);
  });

  it('cabeza: asentir, negar e inclinar (relativos al torso)', () => {
    const nod = run({ head: [0.35, 0, 0] });
    expect(nod.pose.head[0]).toBeCloseTo(0.35, 1);
    const turn = run({ head: [0, -0.5, 0] });
    expect(turn.pose.head[1]).toBeCloseTo(-0.5, 1);
    const tilt = run({ head: [0, 0, 0.3], torso: [0, 0.2, 0] });
    expect(tilt.pose.head[2]).toBeCloseTo(0.3, 1);
    expect(tilt.pose.head[1]).toBeCloseTo(0, 1); // el giro del torso no se suma dos veces
  });
});

describe('Manos, dedos y muñecas', () => {
  const OPEN = [0.05, 0.05, 0.05, 0.05, 0.05];
  const FIST = [1.2, 1.5, 1.5, 1.5, 1.5];
  const POINT = [1.2, 0.05, 1.5, 1.5, 1.5];

  it('mano abierta vs puño vs índice (configuraciones LSA)', () => {
    const base = { rUpper: [0, -1, 0], rFore: [0, 0.4, 0.9] };
    const open = run({ ...base, rHand: { dir: [0, 0.7, 0.7], palm: [0, -0.7, 0.7], curls: OPEN } });
    const fist = run({ ...base, rHand: { dir: [0, 0.7, 0.7], palm: [0, -0.7, 0.7], curls: FIST } });
    const point = run({ ...base, rHand: { dir: [0, 0.7, 0.7], palm: [0, -0.7, 0.7], curls: POINT } });
    open.frame.rFingers.slice(1).forEach((c) => expect(c).toBeLessThan(0.35));
    fist.frame.rFingers.slice(1).forEach((c) => expect(c).toBeGreaterThan(1.1));
    expect(fist.frame.rFingers[0]).toBeGreaterThan(open.frame.rFingers[0]);
    expect(point.frame.rFingers[1]).toBeLessThan(0.35);
    point.frame.rFingers.slice(2).forEach((c) => expect(c).toBeGreaterThan(1.1));
  });

  it('la flexión de dedos no depende de hacia dónde apunte la mano', () => {
    const a = run({ rHand: { dir: [0, -1, 0], palm: [0, 0, 1], curls: [0.6, 0.8, 0.8, 0.8, 0.8] } });
    const b = run({ rHand: { dir: [0.7, 0.2, 0.68], palm: [0, 1, 0], curls: [0.6, 0.8, 0.8, 0.8, 0.8] } });
    a.frame.rFingers.forEach((c, i) => expect(Math.abs(c - b.frame.rFingers[i])).toBeLessThan(0.08));
  });

  it('separación de dedos distingue U (juntos) de V (abiertos)', () => {
    const u = buildPose({ rHand: { dir: [0, 1, 0], palm: [0, 0, 1], curls: [1.2, 0.05, 0.05, 1.5, 1.5], spread: 0.02 } });
    const v = buildPose({ rHand: { dir: [0, 1, 0], palm: [0, 0, 1], curls: [1.2, 0.05, 0.05, 1.5, 1.5], spread: 0.45 } });
    expect(extractFingerSpread(v.rightHand)).toBeGreaterThan(extractFingerSpread(u.rightHand) + 0.3);
  });

  it('muñeca: la palma y los dedos del humanoide copian la orientación real', () => {
    const cases = [
      { dir: [0, 0, 1], palm: [0, 1, 0] },                 // palma arriba, dedos adelante
      { dir: [0, 0, 1], palm: [0, -1, 0] },                // palma abajo
      { dir: [0, 1, 0], palm: [0, 0, 1] },                 // mano arriba, palma al frente (saludo)
      { dir: vec.norm([0.6, 0.6, 0.5]), palm: vec.norm([-0.5, 0, 0.6]) },
      { dir: vec.norm([-0.3, 0.2, 0.93]), palm: [1, 0, 0] },
    ];
    for (const hc of cases) {
      const { fk } = run({ rUpper: [0, -1, 0], rFore: [0, 0.35, 0.94], lUpper: [0, -1, 0], lFore: [0, 0.35, 0.94], rHand: { ...hc, curls: OPEN }, lHand: { ...hc, curls: OPEN } });
      for (const side of ['right', 'left']) {
        const a = fk[side];
        const handDir = vec.sub(a.handTip, a.wrist);
        expect(angleDeg(handDir, hc.dir)).toBeLessThan(12);
        const palmWant = vec.norm(vec.sub(hc.palm, vec.scale(vec.norm(hc.dir), vec.dot(hc.palm, vec.norm(hc.dir)))));
        expect(angleDeg(a.palmNormal, palmWant)).toBeLessThan(12);
      }
    }
  });

  it('asigna manos por cercanía a las muñecas del esqueleto e invierte la etiqueta sin espejo', () => {
    const s = buildPose({ rUpper: [-1, 0, 0], rFore: [-1, 0, 0], lUpper: [1, 0, 0], lFore: [1, 0, 0],
      rHand: { dir: [-1, 0, 0], palm: [0, 0, 1], curls: OPEN }, lHand: { dir: [1, 0, 0], palm: [0, 0, 1], curls: FIST } });
    const res = assignHands([s.leftHand, s.rightHand], [[{ categoryName: 'Right' }], [{ categoryName: 'Left' }]], s.pose);
    expect(res.right).toBe(s.rightHand);
    expect(res.left).toBe(s.leftHand);
    const noPose = assignHands([s.rightHand], [[{ categoryName: 'Left' }]], null);
    expect(noPose.right).toBe(s.rightHand);
  });

  it('extractFingerCurls rechaza datos incompletos', () => {
    expect(extractFingerCurls(null)).toBeNull();
    expect(extractFingerCurls([{ x: 0, y: 0 }])).toBeNull();
  });
});

describe('Rostro (rasgos no manuales de la LSA)', () => {
  const bs = (o) => Object.entries(o).map(([categoryName, score]) => ({ categoryName, score }));

  it('cejas levantadas → pregunta; ceño → frown; sonrisa; boca abierta', () => {
    const q = extractFaceMetrics(bs({ browInnerUp: 0.9, browOuterUpLeft: 0.6, browOuterUpRight: 0.6 }));
    expect(classifyFace(q)).toBe('question');
    expect(classifyFace(extractFaceMetrics(bs({ browDownLeft: 0.8, browDownRight: 0.7 })))).toBe('frown');
    expect(classifyFace(extractFaceMetrics(bs({ mouthSmileLeft: 0.7, mouthSmileRight: 0.6 })))).toBe('smile');
    expect(classifyFace(extractFaceMetrics(bs({ jawOpen: 0.8 })))).toBe('open');
    expect(classifyFace(null)).toBe('neutral');
  });

  it('las métricas faciales viajan en el frame y llegan al humanoide', () => {
    const s = buildPose({});
    const frame = normalizeLandmarks(s.pose, null, null, { faceBlendshapes: { categories: bs({ browInnerUp: 1, jawOpen: 0.5, eyeBlinkLeft: 1 }) } });
    expect(frame.fx.brow).toBeGreaterThan(0.5);
    expect(frame.face).toBe('question');
    const pose = retargetPoseFrame(frame);
    expect(pose.faceBs.jaw).toBe(0.5);
    expect(pose.faceBs.blinkL).toBe(1);
  });
});

describe('Secuencias: interpolación, suavizado, calidad y diagnóstico', () => {
  it('interpola posiciones (no ángulos): el codo pasa suavemente por el medio', () => {
    const f0 = buildPoseFrame({ rUpper: [0, -1, 0], rFore: [0, -1, 0] });
    const f1 = buildPoseFrame({ rUpper: [0, -1, 0], rFore: [0, 0, 1] });
    const mid = interpolatePoseFrames([f0, f1], 0.5);
    const bend = -mid.rElbow[0] / DEG;
    expect(bend).toBeGreaterThan(30);
    expect(bend).toBeLessThan(60);
  });

  it('el suavizado reduce el temblor del tracking en vivo', () => {
    const a = buildPoseFrame({ rUpper: [0, -1, 0], rFore: [0, 0, 1] });
    const jitter = { ...a, rw: a.rw.map((v) => v + 0.2) };
    const s = smoothFrame(a, jitter, 0.5);
    expect(Math.abs(s.rw[0] - a.rw[0])).toBeCloseTo(0.1, 2);
  });

  it('la calidad reporta cobertura de manos, brazos y rostro', () => {
    const f = buildPoseFrame({ rHand: { dir: [0, 1, 0], palm: [0, 0, 1], curls: [0.1, 0.1, 0.1, 0.1, 0.1] } });
    const q = summarizeCaptureQuality(Array.from({ length: 12 }, () => f));
    expect(q.ok).toBe(true);
    expect(q.handRatio).toBe(100);
    expect(q.armRatio).toBe(100);
  });

  it('describePose explica qué entiende el humanoide de cada parte del cuerpo', () => {
    const d = describePose(buildPoseFrame({
      rUpper: [0, -1, 0], rFore: [0, 0, 1],
      rHand: { dir: [0, 0, 1], palm: [0, 1, 0], curls: [1.2, 0.05, 1.5, 1.5, 1.5] },
      torso: [0, 0.3, 0],
    }));
    expect(d.right.elbowDeg).toBeGreaterThan(80);
    expect(d.right.elbowDeg).toBeLessThan(100);
    expect(d.right.fingers[1].state).toBe('extendido');
    expect(d.right.fingers[2].state).toBe('cerrado');
    expect(d.torso.twistDeg).toBeGreaterThan(10);
    expect(d.parts).toMatchObject({ manos: true, brazos: true, codos: true, munecas: true, cuerpo: true });
  });
});

function buildPoseFrame(spec) {
  const s = buildPose(spec);
  return normalizeLandmarks(s.pose, s.rightHand, s.leftHand);
}

import * as THREE from 'three';
import { buildHumanoidRig, applyPoseToRig } from '../components/avatar.js';

describe('Rig Three.js real (buildHumanoidRig + applyPoseToRig)', () => {
  it('las posiciones mundiales de hombros, codos y muñecas en Three.js coinciden con la cinemática directa', () => {
    const rig = buildHumanoidRig(THREE);
    const { pose, fk } = run({
      torso: [0.15, 0.3, -0.1],
      head: [0.2, -0.25, 0.1],
      hips: true,
      rUpper: dirFromAngles(65, -25),
      rFore: vec.norm([0.3, 0.6, 0.7]),
      lUpper: dirFromAngles(45, 35),
      lFore: vec.norm([-0.2, 0.4, 0.85]),
      rHand: { dir: [0, 0.6, 0.8], palm: [0, 0.8, -0.6], curls: [0.1, 0.05, 1.4, 1.4, 1.4] },
    });
    applyPoseToRig(rig, pose, 1);
    rig.root.updateMatrixWorld(true);

    const wp = (obj) => {
      const v = new THREE.Vector3();
      obj.getWorldPosition(v);
      return [v.x, v.y, v.z];
    };

    for (const [side, arm] of [['right', rig.rightArm], ['left', rig.leftArm]]) {
      expect(vec.len(vec.sub(wp(arm.shoulder), fk[side].shoulder))).toBeLessThan(0.002);
      expect(vec.len(vec.sub(wp(arm.elbow), fk[side].elbow))).toBeLessThan(0.002);
      expect(vec.len(vec.sub(wp(arm.wrist), fk[side].wrist))).toBeLessThan(0.002);
    }
  });

  it('el rig Three.js refleja expresión facial (cejas levantadas, mandíbula abierta y parpadeo capturado)', () => {
    const rig = buildHumanoidRig(THREE);
    const baseBrowY = rig.brows[0].position.y;
    applyPoseToRig(rig, {
      torso: [0, 0, 0],
      head: [0, 0, 0],
      rShoulder: [0, 0, 0],
      rElbow: [0, 0, 0],
      rWrist: [0, 0, 0],
      lShoulder: [0, 0, 0],
      lElbow: [0, 0, 0],
      lWrist: [0, 0, 0],
      rHand: 'open',
      lHand: 'open',
      faceBs: { brow: 0.9, frown: 0, jaw: 0.8, smile: 0.1, blinkL: 0.9, blinkR: 0.1, pucker: 0, puff: 0 },
    }, 1);

    expect(rig.brows[0].position.y).toBeGreaterThan(baseBrowY + 0.01);
    expect(rig.mouthInner.scale.y).toBeGreaterThan(0.6);
    expect(rig.eyes[1].scale.y).toBeLessThan(0.2); // ojo izquierdo cerrado
    expect(rig.eyes[0].scale.y).toBeGreaterThan(0.8); // ojo derecho abierto
  });
});

import { parsePoseJsonPayload } from '../components/youtubeTrainer.js';
import { CROP_PRESETS, buildDemoSignFrames } from '../components/cameraTracker.js';

describe('Entrenar con YouTube (parsePoseJsonPayload y presets de recorte)', () => {
  it('parsea .pose.json en formato lsa-pose-v1, array directo o entrada de catálogo', () => {
    const sample = buildDemoSignFrames(10);
    const fromPipeline = parsePoseJsonPayload(JSON.stringify({
      schema: 'lsa-pose-v1',
      gloss: 'GRACIAS',
      duration: 1.6,
      frames: sample,
    }));
    expect(fromPipeline.frames).toHaveLength(10);
    expect(fromPipeline.gloss).toBe('GRACIAS');
    expect(fromPipeline.duration).toBe(1.6);

    const fromArray = parsePoseJsonPayload(sample);
    expect(fromArray.frames).toHaveLength(10);

    const fromEntry = parsePoseJsonPayload({
      gloss: 'HOLA',
      phrases: ['hola'],
      youtube: { videoId: 'dQw4w9WgXcQ', start: 1, end: 3 },
      avatar: { poseFrames: sample, duration: 2 },
    });
    expect(fromEntry.frames).toHaveLength(10);
    expect(fromEntry.youtube.videoId).toBe('dQw4w9WgXcQ');
  });

  it('rechaza archivos JSON sin cuadros de pose válidos y expone presets de recorte PiP', () => {
    expect(() => parsePoseJsonPayload({ frames: [] })).toThrow();
    expect(CROP_PRESETS.rightPip.w).toBeLessThan(1);
    expect(CROP_PRESETS.leftPip.x).toBe(0);
    expect(CROP_PRESETS.full).toMatchObject({ x: 0, y: 0, w: 1, h: 1 });
  });
});


