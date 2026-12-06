/**
 * Surface finishes. Procedural canvas maps (no downloads): a fine powder-coat grain for the airframe and a
 * twill carbon weave for the console tops. Together with the environment map they break up the flat,
 * evenly lit look of plain painted boxes.
 */
import * as THREE from "three";
import { makeCanvas } from "./textures";

function grain(size = 256) {
  const { c, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 118 + Math.random() * 40;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // a few soft blotches so the sheen is uneven, like real paint
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 10 + Math.random() * 40;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = Math.random() < 0.5 ? "rgba(255,255,255,.06)" : "rgba(0,0,0,.08)";
    g.addColorStop(0, a);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  t.anisotropy = 4;
  return t;
}

function carbon(size = 256) {
  const { c, ctx } = makeCanvas(size, size);
  const n = 16; // tows per side
  const s = size / n;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // 2x2 twill: the over/under direction shifts one tow per row
      const horiz = Math.floor((x + y) / 2) % 2 === 0;
      const g = horiz ? ctx.createLinearGradient(x * s, y * s, x * s, y * s + s) : ctx.createLinearGradient(x * s, y * s, x * s + s, y * s);
      g.addColorStop(0, "#0c0d0f");
      g.addColorStop(0.5, "#202327");
      g.addColorStop(1, "#0c0d0f");
      ctx.fillStyle = g;
      ctx.fillRect(x * s, y * s, s, s);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(7, 7);
  t.anisotropy = 8;
  return t;
}

const GRAIN = typeof document !== "undefined" ? grain() : null;
const CARBON = typeof document !== "undefined" ? carbon() : null;

/** Satin graphite powder coat: the airframe and panel shells. */
export const graphite = new THREE.MeshStandardMaterial({
  color: "#1a1d21",
  metalness: 0.45,
  roughness: 0.62,
  roughnessMap: GRAIN,
  bumpMap: GRAIN,
  bumpScale: 0.6,
});
/** Deeper, flatter black for recesses and the lower panel. */
export const graphiteDeep = new THREE.MeshStandardMaterial({
  color: "#0d0f11",
  metalness: 0.3,
  roughness: 0.85,
  roughnessMap: GRAIN,
  bumpMap: GRAIN,
  bumpScale: 0.4,
});
/** Clear-coated carbon weave for the console tops. */
export const carbonTop = new THREE.MeshStandardMaterial({
  map: CARBON,
  color: "#ffffff",
  metalness: 0.35,
  roughness: 0.32,
  bumpMap: CARBON,
  bumpScale: 0.5,
});
