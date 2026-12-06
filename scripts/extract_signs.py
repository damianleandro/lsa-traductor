#!/usr/bin/env python3
"""Extrae las 28 señas del Alfabeto Manual Argentino (CAS 2022) desde el PDF oficial.

Uso:  python3 scripts/extract_signs.py
Entrada: source/cas.pdf  (https://cas.org.ar/alfabeto-manual-argentino/)
Salida:  src/assets/signs/<id>.webp  +  source/contact_sheet.png

Estrategia: se rasteriza el PDF y se construye una máscara de los píxeles
"azules" (anillos de cada medallón). Las proyecciones horizontales/verticales de
esa máscara delimitan filas y columnas de la grilla (5 columnas x 6 filas; la
última fila contiene solo X, Y, Z en las columnas 2-4).
"""
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "source" / "cas.pdf"
OUT = ROOT / "src" / "assets" / "signs"
DPI = 300

# Geometría de la celda V (en px de una celda de 360 px) — ajustada a ojo
# sobre source/contact_sheet.png.
V_LINE = ((122, 228), (248, 103))
V_DISK = (186, 165, 114)
V_BADGE_TOP = 240
V_B1 = (0, 80, 92, 172)
V_B2 = (266, 152, 360, 242)

GRID = [
    ["a", "b", "c", "ch", "d"],
    ["e", "f", "g", "h", "i"],
    ["j", "k", "l", "m", "n"],
    ["n_tilde", "o", "p", "q", "r"],
    ["s", "t", "u", "v", "w"],
    [None, "x", "y", "z", None],
]


def runs(profile, thresh, min_len):
    """Devuelve rangos contiguos [ini, fin) donde profile > thresh."""
    on = profile > thresh
    out, start = [], None
    for i, v in enumerate(on):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if i - start >= min_len:
                out.append((start, i))
            start = None
    if start is not None and len(on) - start >= min_len:
        out.append((start, len(on)))
    return out


def main():
    page = pymupdf.open(SRC)[0]
    pix = page.get_pixmap(dpi=DPI, alpha=False)
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    W, H = img.size
    a = np.asarray(img).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    blue = (b - r > 60) & (b > 150)

    # Recortar encabezado y pie (bandas con degradado azul).
    top, bot = int(H * 0.105), int(H * 0.895)
    body = blue[top:bot]

    rows = runs(body.sum(axis=1), W * 0.02, int(H * 0.05))
    cols = runs(body.sum(axis=0), H * 0.02, int(W * 0.08))
    print("filas:", len(rows), rows)
    print("columnas:", len(cols), cols)
    assert len(rows) == 6 and len(cols) == 5, "La grilla detectada no coincide con 6x5"

    OUT.mkdir(parents=True, exist_ok=True)
    tiles = {}
    for ri, (y0, y1) in enumerate(rows):
        for ci, (x0, x1) in enumerate(cols):
            sid = GRID[ri][ci]
            if sid is None:
                continue
            px, py = int(W * 0.022), int(W * 0.003)
            box = (x0 - px, top + y0 - py, x1 + px, top + y1 + py)
            tile = img.crop(box)
            if sid != "v":
                # Solo la celda V usa el margen lateral (insignias de variantes);
                # en el resto se limpia para no arrastrar restos de celdas vecinas.
                d = ImageDraw.Draw(tile)
                m = px - int(W * 0.004)
                d.rectangle((0, 0, m, tile.height), fill="white")
                d.rectangle((tile.width - m, 0, tile.width, tile.height), fill="white")
            # Lienzo cuadrado blanco para un tamaño uniforme.
            side = max(tile.size)
            sq = Image.new("RGB", (side, side), "white")
            sq.paste(tile, ((side - tile.width) // 2, (side - tile.height) // 2))
            sq = sq.resize((360, 360), Image.LANCZOS)
            if sid == "v":
                # La celda V contiene dos variantes; se guardan completas y
                # también la celda original para referencia.
                tiles["v"] = sq
            else:
                tiles[sid] = sq

    # Variantes de V: la celda oficial muestra ambas separadas por una diagonal.
    # Para cada variante se conserva la ilustración original y se atenúa la
    # mitad (y la insignia) de la otra variante. Coordenadas en la celda de 360 px.
    v = tiles["v"].convert("RGBA")
    W2 = v.width
    yy, xx = np.mgrid[0:W2, 0:W2]
    k = W2 / 360  # coordenadas relativas a una celda de 360 px (con margen)
    (lx0, ly0), (lx1, ly1) = (V_LINE[0][0] * k, V_LINE[0][1] * k), (V_LINE[1][0] * k, V_LINE[1][1] * k)
    side = (lx1 - lx0) * (yy - ly0) - (ly1 - ly0) * (xx - lx0)  # <0: arriba-izq
    cxd, cyd, rd = (c * k for c in V_DISK)
    disk = ((xx - cxd) ** 2 + (yy - cyd) ** 2 < rd ** 2) & (yy < V_BADGE_TOP * k)
    def box(b):
        return (xx >= b[0] * k) & (xx <= b[2] * k) & (yy >= b[1] * k) & (yy <= b[3] * k)
    badge1, badge2 = box(V_B1), box(V_B2)
    regions = {
        "v1": (disk & (side > 0)) | badge2,   # se atenúa la variante 2
        "v2": (disk & (side < 0)) | badge1,   # se atenúa la variante 1
    }
    for name, m in regions.items():
        overlay = np.zeros((W2, W2, 4), dtype="uint8")
        overlay[m] = (255, 255, 255, 205)
        tiles[name] = Image.alpha_composite(v, Image.fromarray(overlay, "RGBA")).convert("RGB")

    for sid, im in tiles.items():
        im.save(OUT / f"{sid}.webp", "WEBP", quality=88, method=6)

    # Hoja de contacto para revisión visual.
    ids = list(tiles)
    n = 8
    cell = 180
    sheet = Image.new("RGB", (n * cell, ((len(ids) + n - 1) // n) * (cell + 24)), "white")
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", 18)
    except OSError:
        font = ImageFont.load_default()
    for i, sid in enumerate(ids):
        x, y = (i % n) * cell, (i // n) * (cell + 24)
        sheet.paste(tiles[sid].resize((cell, cell)), (x, y))
        d.text((x + 6, y + cell + 2), sid, fill="black", font=font)
    sheet.save(ROOT / "source" / "contact_sheet.png")
    print(f"{len(tiles)} imágenes generadas en {OUT}")


if __name__ == "__main__":
    main()
