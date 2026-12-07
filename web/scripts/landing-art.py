"""Landing artwork: painted sky-and-field scenes, generated (no stock photos, no licences).

Run from the repo root:  python3 web/scripts/landing-art.py
Writes web/public/landing/<scene>.jpg. Film grain is a CSS overlay, not baked in (it compresses badly).
"""

from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

OUT = Path(__file__).resolve().parent.parent / "public" / "landing"


def hexrgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255


def fbm(h: int, w: int, base: float, octaves: int, seed: int, sx: float = 1.0, sy: float = 1.0) -> np.ndarray:
    """Fractal value noise in [0, 1]. base = cells across the width at the first octave; sx/sy stretch it."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        cw = max(2, int(base * (2**o) / sx))
        ch = max(2, int(base * (2**o) * h / w / sy))
        grid = rng.random((ch, cw)).astype(np.float32)
        layer = np.asarray(Image.fromarray(grid).resize((w, h), Image.BICUBIC), np.float32)
        acc += amp * layer
        total += amp
        amp *= 0.5
    acc /= total
    return np.clip((acc - acc.min()) / (acc.max() - acc.min() + 1e-6), 0, 1)


def smooth(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def scene(
    name: str,
    w: int,
    h: int,
    seed: int,
    sky: tuple[str, str, str],
    cloud_lit: str,
    cloud_dark: str,
    field: tuple[str, str],
    horizon: float,
    cover: float,
    sun_x: float,
    clear_centre: float,
    haze: float,
    light: float = 1.0,
) -> None:
    W, H = w, h
    y = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    x = np.linspace(0, 1, W, dtype=np.float32)[None, :]

    # Sky: three-stop gradient, top → middle → warm horizon, plus a low sun glow.
    top, mid, low = (hexrgb(c) for c in sky)
    t = np.clip(y / horizon, 0, 1)
    sky_rgb = np.where(t[..., None] < 0.55, lerp(top, mid, (t / 0.55)[..., None]), lerp(mid, low, ((t - 0.55) / 0.45)[..., None]))
    sky_rgb = np.broadcast_to(sky_rgb, (H, W, 3)).copy()
    glow = np.exp(-(((x - sun_x) / 0.35) ** 2) - (((y - horizon) / 0.28) ** 2))
    sky_rgb = lerp(sky_rgb, hexrgb(cloud_lit), (0.35 * glow)[..., None])

    # Clouds: stretched fbm, thresholded, thinned in the middle so the subject has clear sky.
    d = fbm(H, W, 3.2, 7, seed, sx=1.9, sy=1.0)
    d2 = fbm(H, W, 9, 5, seed + 1)
    d3 = fbm(H, W, 26, 4, seed + 5)
    d = 0.66 * d + 0.24 * d2 + 0.10 * d3
    side = 1 - clear_centre * np.exp(-(((x - 0.5) / 0.2) ** 2))
    band = smooth(0.0, 0.18, y) * (1 - smooth(horizon * 0.45, horizon - 0.02, y) * 0.85)
    dens = d * side * np.clip(band, 0, 1)
    a = smooth(1 - cover, 1 - cover + 0.12, dens) ** 0.8
    # Self-shadowing: brighter where the density toward the sun is lower.
    dx = 22 if sun_x >= 0.5 else -22
    pad = np.pad(dens, 40, mode="edge")
    toward = pad[40 - 16 : 40 - 16 + H, 40 + dx : 40 + dx + W]  # density one step toward the light (up, sunward)
    shift = dens - toward
    depth = smooth(1 - cover, 1 - cover + 0.35, dens)  # thick cores sit in their own shadow
    lit = np.clip(0.62 - 3.2 * shift - 0.35 * depth + 0.2 * (1 - y / horizon), 0, 1) * light
    cloud = lerp(hexrgb(cloud_dark), hexrgb(cloud_lit), lit[..., None])
    img = lerp(sky_rgb, cloud, (a * 0.96)[..., None])

    # Field: grass streaks (noise stretched tall), light patches, haze at the horizon line.
    fy = np.clip((y - horizon) / (1 - horizon), 0, 1)
    near, far = hexrgb(field[0]), hexrgb(field[1])
    g = lerp(far, near, (fy**0.6)[..., None])
    fine = fbm(H, W, 420, 2, seed + 2, sx=1.0, sy=5.0)  # distant blades: short and fine
    coarse = fbm(H, W, 150, 3, seed + 6, sx=1.0, sy=4.0)  # near blades: bigger
    blades = lerp(fine, coarse, fy)
    patches = fbm(H, W, 6, 4, seed + 3)
    clumps = fbm(H, W, 30, 3, seed + 7)
    tone = (0.62 + 0.55 * blades * (0.3 + fy) + 0.3 * (patches - 0.5) - 0.25 * smooth(0.55, 0.8, clumps) * fy)[..., None]
    g = np.broadcast_to(g, (H, W, 3)) * tone
    hz = np.exp(-((y - horizon) / 0.035) ** 2) * haze
    g = lerp(g, hexrgb(sky[2]), np.clip(hz, 0, 1)[..., None])
    # A soft, ragged horizon (tree line far away) instead of a ruler-straight edge.
    edge = horizon + 0.006 * (fbm(1, W, 40, 3, seed + 4)[0] - 0.5) + 0.004 * np.sin(x * 9)
    m = smooth(-0.004, 0.004, y - edge)[..., None]
    img = lerp(img, g, m)

    # Grade: lifted blacks, a touch of warmth, soft vignette.
    img = 0.045 + 0.94 * img
    img[..., 0] *= 1.02
    img[..., 2] *= 0.97
    vig = 1 - 0.35 * (((x - 0.5) / 0.75) ** 2 + ((y - 0.45) / 0.8) ** 2)
    img *= np.clip(vig, 0, 1)[..., None]

    out = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8))
    out = out.filter(ImageFilter.GaussianBlur(0.6))
    OUT.mkdir(parents=True, exist_ok=True)
    out.save(OUT / f"{name}.jpg", quality=82, optimize=True, progressive=True)
    print(name, out.size, (OUT / f"{name}.jpg").stat().st_size // 1024, "KB")


if __name__ == "__main__":
    # Hero: early morning, clear sky in the middle for the falling chute.
    scene("hero", 1920, 1200, 7, ("#2e5568", "#7aa0ad", "#e6d6b8"), "#f4e9d4", "#7f8e98", ("#1c2614", "#7d8a5a"),
          horizon=0.72, cover=0.52, sun_x=0.62, clear_centre=0.75, haze=0.7)
    # Card 1, watch: heavy weather rolling in.
    scene("watch", 900, 1200, 21, ("#27333d", "#55636c", "#a7a493"), "#c9c3b2", "#3d4850", ("#151a12", "#4d553c"),
          horizon=0.78, cover=0.6, sun_x=0.2, clear_centre=0.1, haze=0.5, light=0.85)
    # Card 2, step in: bright, open sky (the chute is drawn on top in SVG).
    scene("deploy", 900, 1200, 33, ("#3a6b86", "#8db6c4", "#efe0c2"), "#fbf2e2", "#93a3ad", ("#202c16", "#86935e"),
          horizon=0.82, cover=0.5, sun_x=0.75, clear_centre=0.85, haze=0.6)
    # Card 3, landed: low golden light over the field.
    scene("landed", 900, 1200, 45, ("#4a6a7a", "#c9b597", "#f0c58e"), "#ffe2b8", "#8a7f74", ("#1d2412", "#8a8a52"),
          horizon=0.6, cover=0.4, sun_x=0.55, clear_centre=0.5, haze=0.8)
