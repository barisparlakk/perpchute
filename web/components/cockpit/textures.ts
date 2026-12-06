/**
 * Canvas-drawn instrument faces and panel artwork. Faces are redrawn only when what they print changes
 * (scale, label, the digital readout); needles are separate meshes, so moving them costs nothing here.
 */
import * as THREE from "three";

export const INK = "#0e1012";
export const AMBER = "#f2a93b";
export const AMBER_DIM = "#a8742a";
export const PAPER = "#e6e3dc";
export const MUTE = "#8b9097";
export const RED = "#e5534b";
export const SAFE = "#74a98a";

let monoFamily = "ui-monospace, Menlo, monospace";
let sansFamily = "Helvetica Neue, Arial, sans-serif";

/** Reads the next/font family names off <html> so canvas text uses IBM Plex like the page. */
export function readFonts() {
  if (typeof document === "undefined") return;
  const cs = getComputedStyle(document.documentElement);
  const m = cs.getPropertyValue("--font-plex-mono").trim();
  const s = cs.getPropertyValue("--font-plex-sans").trim();
  if (m) monoFamily = `${m}, ui-monospace, monospace`;
  if (s) sansFamily = `${s}, sans-serif`;
}

export const mono = (px: number, weight = 500) => `${weight} ${px}px ${monoFamily}`;
export const sans = (px: number, weight = 500) => `${weight} ${px}px ${sansFamily}`;

export function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  return { c, ctx };
}

export function canvasTexture(c: HTMLCanvasElement, anisotropy = 4) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function spaced(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number, align: "center" | "left" | "right" = "center") {
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let cx = align === "center" ? x - total / 2 : align === "right" ? x - total : x;
  const prev = ctx.textAlign;
  ctx.textAlign = "left";
  chars.forEach((ch, i) => {
    ctx.fillText(ch, cx, y);
    cx += widths[i] + spacing;
  });
  ctx.textAlign = prev;
}

// ---------------------------------------------------------------- round gauges

export interface GaugeSpec {
  label: string;
  unit: string;
  min: number;
  max: number;
  major: number;
  minor: number;
  labelEvery: number;
  fmtTick?: (v: number) => string;
  /** Amber notch (policy trigger). */
  notch?: number;
  /** Red arc from here to max (liquidation). */
  redFrom?: number;
  /** Green arc min → here (safe), drawn faint. */
  safeTo?: number;
}

/** 270° sweep, 0 = straight up, clockwise positive. */
export const SWEEP = 270;
export function gaugeAngle(spec: Pick<GaugeSpec, "min" | "max">, v: number) {
  const f = Math.min(1.04, Math.max(-0.02, (v - spec.min) / (spec.max - spec.min)));
  return ((-SWEEP / 2 + SWEEP * f) * Math.PI) / 180;
}

export function drawGaugeFace(ctx: CanvasRenderingContext2D, size: number, spec: GaugeSpec, readout: string, readoutTone = AMBER) {
  const c = size / 2;
  const R = size * 0.47;
  ctx.clearRect(0, 0, size, size);

  // face
  const g = ctx.createRadialGradient(c, c * 0.85, R * 0.1, c, c, R);
  g.addColorStop(0, "#16191c");
  g.addColorStop(1, "#090a0c");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(c, c, R, 0, Math.PI * 2);
  ctx.fill();

  // inner rim
  ctx.strokeStyle = "#2c3137";
  ctx.lineWidth = size * 0.008;
  ctx.beginPath();
  ctx.arc(c, c, R * 0.985, 0, Math.PI * 2);
  ctx.stroke();

  const toCanvas = (a: number) => a - Math.PI / 2; // our 0 = up; canvas 0 = right
  const arc = (from: number, to: number, r: number, color: string, w: number, alpha = 1) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(c, c, r, toCanvas(gaugeAngle(spec, from)), toCanvas(gaugeAngle(spec, to)));
    ctx.stroke();
    ctx.restore();
  };

  if (spec.safeTo != null) arc(spec.min, spec.safeTo, R * 0.86, SAFE, size * 0.022, 0.55);
  if (spec.redFrom != null) arc(spec.redFrom, spec.max, R * 0.86, RED, size * 0.03, 0.95);

  // ticks
  const eps = spec.minor / 1000;
  for (let v = spec.min; v <= spec.max + eps; v += spec.minor) {
    const rv = Math.round(v * 1000) / 1000;
    const isMajor = Math.abs(rv / spec.major - Math.round(rv / spec.major)) < 1e-6;
    const a = toCanvas(gaugeAngle(spec, rv));
    const r0 = R * 0.93;
    const r1 = R * (isMajor ? 0.78 : 0.85);
    ctx.strokeStyle = isMajor ? PAPER : "#7d838a";
    ctx.lineWidth = size * (isMajor ? 0.011 : 0.005);
    ctx.beginPath();
    ctx.moveTo(c + r0 * Math.cos(a), c + r0 * Math.sin(a));
    ctx.lineTo(c + r1 * Math.cos(a), c + r1 * Math.sin(a));
    ctx.stroke();
    const isLabel = Math.abs(rv / spec.labelEvery - Math.round(rv / spec.labelEvery)) < 1e-6;
    if (isLabel) {
      ctx.fillStyle = PAPER;
      ctx.font = mono(size * 0.068, 500);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const rl = R * 0.64;
      ctx.fillText(spec.fmtTick ? spec.fmtTick(rv) : String(rv), c + rl * Math.cos(a), c + rl * Math.sin(a));
    }
  }

  // trigger notch
  if (spec.notch != null) {
    const a = toCanvas(gaugeAngle(spec, spec.notch));
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    const tip = R * 0.8;
    const base = R * 0.97;
    const half = 0.045;
    ctx.moveTo(c + tip * Math.cos(a), c + tip * Math.sin(a));
    ctx.lineTo(c + base * Math.cos(a - half), c + base * Math.sin(a - half));
    ctx.lineTo(c + base * Math.cos(a + half), c + base * Math.sin(a + half));
    ctx.closePath();
    ctx.fill();
  }

  // label
  ctx.fillStyle = MUTE;
  ctx.font = mono(size * 0.05, 500);
  ctx.textBaseline = "middle";
  spaced(ctx, spec.label.toUpperCase(), c, c - R * 0.3, size * 0.008);

  // digital readout window
  const ww = R * 0.92;
  const wh = R * 0.3;
  const wx = c - ww / 2;
  const wy = c + R * 0.36;
  ctx.fillStyle = "#050607";
  ctx.strokeStyle = "#2a2e33";
  ctx.lineWidth = size * 0.006;
  roundRect(ctx, wx, wy, ww, wh, size * 0.012);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = readoutTone;
  ctx.font = mono(size * 0.1, 500);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(readout, c - (spec.unit ? size * 0.03 : 0), wy + wh / 2 + size * 0.004);
  if (spec.unit) {
    const tw = ctx.measureText(readout).width; // still the readout font here
    ctx.fillStyle = MUTE;
    ctx.font = mono(size * 0.042, 500);
    ctx.textAlign = "left";
    ctx.fillText(spec.unit, c - size * 0.03 + tw / 2 + size * 0.012, wy + wh / 2 + size * 0.012);
  }
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------- multi-function display

export interface MfdContent {
  title: string;
  lines: { k: string; v: string; tone?: "amber" | "red" | "paper" | "mute" | "safe" }[];
  /** Liquidation-distance tape on the right edge: % price move to liquidation (null = hide). */
  tape?: number | null;
  footer?: string;
}

const TONE: Record<string, string> = { amber: AMBER, red: RED, paper: PAPER, mute: MUTE, safe: SAFE };

export function drawMfd(ctx: CanvasRenderingContext2D, w: number, h: number, m: MfdContent, scan: number) {
  ctx.fillStyle = "#07080a";
  ctx.fillRect(0, 0, w, h);
  const pad = w * 0.05;

  // header bar
  ctx.fillStyle = AMBER;
  ctx.font = mono(h * 0.066, 500);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  spaced(ctx, m.title.toUpperCase(), pad, h * 0.09, w * 0.004, "left");
  ctx.fillStyle = "#2a2015";
  ctx.fillRect(pad, h * 0.15, w - pad * 2, 2);

  const tapeW = m.tape != null ? w * 0.2 : 0;
  const colR = w - pad - tapeW - (tapeW ? w * 0.03 : 0);

  m.lines.slice(0, 6).forEach((l, i) => {
    const y = h * 0.25 + i * h * 0.112;
    ctx.fillStyle = MUTE;
    ctx.font = mono(h * 0.056, 500);
    ctx.textAlign = "left";
    spaced(ctx, l.k.toUpperCase(), pad, y, w * 0.002, "left");
    ctx.fillStyle = TONE[l.tone ?? "paper"];
    ctx.font = mono(h * 0.07, 500);
    ctx.textAlign = "right";
    ctx.fillText(l.v, colR, y);
  });

  if (m.tape != null) {
    const x0 = w - pad - tapeW;
    const y0 = h * 0.2;
    const th = h * 0.66;
    ctx.strokeStyle = "#2a2e33";
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, tapeW, th);
    // 0% (liquidation) at the bottom, 10% at the top
    const yOf = (p: number) => y0 + th - (Math.min(10, Math.max(0, p)) / 10) * th;
    ctx.fillStyle = "rgba(229,83,75,.35)";
    ctx.fillRect(x0 + 1, yOf(1), tapeW - 2, y0 + th - yOf(1) - 1);
    for (let p = 0; p <= 10; p += 1) {
      const y = yOf(p);
      ctx.strokeStyle = p % 5 === 0 ? PAPER : "#5d636b";
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + (p % 5 === 0 ? tapeW * 0.35 : tapeW * 0.2), y);
      ctx.stroke();
      if (p % 5 === 0) {
        ctx.fillStyle = MUTE;
        ctx.font = mono(h * 0.04, 500);
        ctx.textAlign = "right";
        ctx.fillText(`${p}`, x0 + tapeW - 6, y);
      }
    }
    const py = yOf(m.tape);
    ctx.fillStyle = m.tape < 2 ? RED : AMBER;
    ctx.beginPath();
    ctx.moveTo(x0 - 4, py);
    ctx.lineTo(x0 + tapeW * 0.5, py - h * 0.03);
    ctx.lineTo(x0 + tapeW * 0.5, py + h * 0.03);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = MUTE;
    ctx.font = mono(h * 0.04, 500);
    ctx.textAlign = "center";
    ctx.fillText("LIQ %", x0 + tapeW / 2, y0 + th + h * 0.05);
  }

  if (m.footer) {
    ctx.fillStyle = "#5d636b";
    ctx.font = mono(h * 0.042, 500);
    ctx.textAlign = "left";
    ctx.fillText(m.footer.toUpperCase(), pad, h * 0.93);
  }

  // scanlines + a slow refresh band
  ctx.fillStyle = "rgba(0,0,0,.22)";
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  const by = (scan % 1) * h;
  const band = ctx.createLinearGradient(0, by - h * 0.08, 0, by);
  band.addColorStop(0, "rgba(242,169,59,0)");
  band.addColorStop(1, "rgba(242,169,59,.06)");
  ctx.fillStyle = band;
  ctx.fillRect(0, by - h * 0.08, w, h * 0.08);
}

// ---------------------------------------------------------------- small textures

export function annunciatorTexture(label: string, color: string) {
  const { c, ctx } = makeCanvas(256, 96);
  ctx.fillStyle = "#0b0c0d";
  ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = "#2b2f34";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 92);
  ctx.fillStyle = color;
  ctx.font = mono(label.length > 9 ? 26 : 30, 500);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  spaced(ctx, label, 128, 50, 2);
  return canvasTexture(c);
}

export function stripeTexture() {
  const { c, ctx } = makeCanvas(128, 128);
  ctx.fillStyle = "#e2a42e";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#111214";
  for (let i = -128; i < 256; i += 48) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 24, 0);
    ctx.lineTo(i + 24 + 128, 128);
    ctx.lineTo(i + 128, 128);
    ctx.closePath();
    ctx.fill();
  }
  const t = canvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function glowTexture() {
  const { c, ctx } = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,.45)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return canvasTexture(c, 1);
}

/** Small engraved placard (switch labels, warnings). */
export function placardTexture(lines: string[], opts: { w?: number; h?: number; color?: string; bg?: string; border?: string } = {}) {
  const w = opts.w ?? 512;
  const h = opts.h ?? 128;
  const { c, ctx } = makeCanvas(w, h);
  ctx.fillStyle = opts.bg ?? "#15181b";
  ctx.fillRect(0, 0, w, h);
  if (opts.border) {
    ctx.strokeStyle = opts.border;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
  }
  ctx.fillStyle = opts.color ?? PAPER;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lh = h / (lines.length + 0.6);
  lines.forEach((l, i) => {
    ctx.font = mono(Math.min(lh * 0.62, 44), 500);
    spaced(ctx, l, w / 2, lh * (i + 0.8), 3);
  });
  return canvasTexture(c);
}
