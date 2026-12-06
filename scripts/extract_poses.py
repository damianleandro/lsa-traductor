#!/usr/bin/env python3
"""
Pipeline offline de extracción de poses 3D normalizadas para el Avatar Señante LSA.

Uso:
    python3 scripts/extract_poses.py input_video.mp4 --gloss HOLA --start 4.0 --end 6.2 --out public/poses/hola.pose.json

Requisitos (entorno de entrenamiento):
    pip install mediapipe opencv-python numpy

Diseño orientado a cumplimiento legal y privacidad:
  - Procesa únicamente videos autorizados (datasets académicos LSA64 / LSA-T,
    material Creative Commons CC-BY o grabaciones propias con consentimiento).
  - Extrae exclusivamente coordenadas geométricas normalizadas (muñecas, codos,
    hombros, configuración de manos y orientación de cabeza) cuantizadas a 3
    decimales, descartando por completo el video y la imagen del intérprete.
"""

import argparse
import json
import sys
from pathlib import Path


def classify_handshape(hand_landmarks) -> str:
    """Clasificación liviana de la configuración de mano a partir de 21 landmarks."""
    if not hand_landmarks:
        return "open"
    lm = hand_landmarks.landmark
    # Comparar punta (tip) vs articulación media (pip) en eje Y (menor Y = dedo extendido).
    extended = [
        lm[8].y < lm[6].y,   # índice
        lm[12].y < lm[10].y, # medio
        lm[16].y < lm[14].y, # anular
        lm[20].y < lm[18].y, # meñique
    ]
    count = sum(extended)
    if count == 0:
        return "fist"
    if extended == [True, False, False, False]:
        return "point"
    if extended == [True, True, False, False]:
        return "peace"
    if extended == [True, False, False, True]:
        return "horns"
    return "open"


def extract_poses(video_path: Path, start: float, end: float | None, target_fps: int) -> dict:
    try:
        import cv2
        import mediapipe as mp
        import numpy as np
    except ImportError as exc:
        raise SystemExit(
            "Faltan dependencias de visión por computadora. Instalá con:\n"
            "  pip install mediapipe opencv-python numpy"
        ) from exc

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise SystemExit(f"No se pudo abrir el video: {video_path}")

    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    step = max(1, int(round(src_fps / target_fps)))
    start_frame = int(max(0.0, start) * src_fps)
    end_frame = int(end * src_fps) if end is not None else int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

    frames = []
    mp_holistic = mp.solutions.holistic

    with mp_holistic.Holistic(
        static_image_mode=False,
        model_complexity=1,
        smooth_landmarks=True,
        min_detection_confidence=0.5,
        min_tracking_confidence=0.5,
    ) as holistic:
        idx = start_frame
        while idx <= end_frame:
            ok, bgr = cap.read()
            if not ok:
                break
            if (idx - start_frame) % step == 0:
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                res = holistic.process(rgb)
                if res.pose_landmarks:
                    plm = res.pose_landmarks.landmark
                    # Normalizar respecto al punto medio y ancho de hombros (invariante a cámara).
                    ls = np.array([plm[11].x, plm[11].y, plm[11].z])
                    rs = np.array([plm[12].x, plm[12].y, plm[12].z])
                    origin = (ls + rs) / 2.0
                    scale = float(np.linalg.norm(ls[:2] - rs[:2])) or 1.0

                    def norm_pt(i: int) -> list[float]:
                        pt = (np.array([plm[i].x, plm[i].y, plm[i].z]) - origin) / scale
                        return [round(float(v), 3) for v in pt]

                    nose = norm_pt(0)
                    frames.append({
                        "rw": norm_pt(16),  # muñeca derecha
                        "lw": norm_pt(15),  # muñeca izquierda
                        "re": norm_pt(14),  # codo derecho
                        "le": norm_pt(13),  # codo izquierdo
                        "head": [round(nose[1] * 0.3, 3), round(nose[0] * 0.4, 3), 0.0],
                        "rHand": classify_handshape(res.right_hand_landmarks),
                        "lHand": classify_handshape(res.left_hand_landmarks),
                    })
            idx += 1

    cap.release()
    return {
        "schema": "lsa-pose-v1",
        "fps": target_fps,
        "duration": round(len(frames) / max(1, target_fps), 2),
        "frames": frames,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Extrae poses 3D normalizadas (.pose.json) para el avatar LSA.")
    parser.add_argument("video", type=Path, help="Ruta al video fuente autorizado (mp4/webm)")
    parser.add_argument("--gloss", required=True, help="Glosa LSA asociada (ej. HOLA, BUEN-DIA)")
    parser.add_argument("--start", type=float, default=0.0, help="Segundo de inicio")
    parser.add_argument("--end", type=float, default=None, help="Segundo de fin")
    parser.add_argument("--fps", type=int, default=15, help="Cuadros por segundo objetivo (default: 15)")
    parser.add_argument("--out", type=Path, required=True, help="Archivo .pose.json de salida")
    args = parser.parse_args()

    data = extract_poses(args.video, args.start, args.end, args.fps)
    data["gloss"] = args.gloss.upper()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"OK: {len(data['frames'])} cuadros guardados en {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
