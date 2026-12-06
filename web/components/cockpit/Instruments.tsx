"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { GAUGES, KNOB, LAMPS, LINK_LAMPS, MFD, SWITCHES } from "./layout";
import type { FrameState, GaugeTarget } from "./state";
import { cockpit } from "./store";
import {
  AMBER,
  annunciatorTexture,
  canvasTexture,
  drawGaugeFace,
  drawMfd,
  gaugeAngle,
  glowTexture,
  makeCanvas,
  mono,
  PAPER,
  placardTexture,
  RED,
} from "./textures";

/** Per-frame state shared by all instruments (written by <Driver/> before they run). */
export const frame: { s: FrameState | null; t: number } = { s: null, t: 0 };

/** Panel lights come up one instrument after another, with a short flicker. */
/** Brightness for a backlit part: 1 without bloom; above 1 with bloom so it glows (k = how much it shines). */
export const lit = (k = 1) => 1 + (cockpit.glow - 1) * k;

export function powerAt(boot: number, index: number) {
  const t = boot - 0.15 - index * 0.11;
  if (t <= 0) return 0.04;
  if (t < 0.18) return Math.floor(t * 60) % 3 === 0 ? 0.25 : 0.9;
  return 1;
}

/** Underdamped spring: needles overshoot a little and settle, like a real movement. */
class Spring {
  x: number;
  v = 0;
  constructor(x: number) {
    this.x = x;
  }
  step(target: number, dt: number, k = 70, c = 11) {
    const h = Math.min(dt, 1 / 30);
    const a = k * (target - this.x) - c * this.v;
    this.v += a * h;
    this.x += this.v * h;
    return this.x;
  }
}

// ---------------------------------------------------------------- shared materials and geometry

const bezelMat = new THREE.MeshStandardMaterial({ color: "#2a2e33", metalness: 0.75, roughness: 0.38 });
const darkMetal = new THREE.MeshStandardMaterial({ color: "#16191c", metalness: 0.5, roughness: 0.55 });
const needleMat = new THREE.MeshBasicMaterial({ color: PAPER, toneMapped: false });
const needleTipMat = new THREE.MeshBasicMaterial({ color: AMBER, toneMapped: false });

function bezelGeometry(r: number) {
  // A bevelled ring profile, turned on a lathe.
  const pts = [
    [r * 1.0, 0],
    [r * 1.0, 0.012],
    [r * 1.06, 0.02],
    [r * 1.13, 0.016],
    [r * 1.16, 0.004],
    [r * 1.16, 0],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 64);
  g.rotateX(Math.PI / 2);
  return g;
}

function needleGeometry(len: number, w: number) {
  const s = new THREE.Shape();
  s.moveTo(-w, -len * 0.18);
  s.lineTo(w, -len * 0.18);
  s.lineTo(w * 0.45, len * 0.84);
  s.lineTo(0, len);
  s.lineTo(-w * 0.45, len * 0.84);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function tipGeometry(len: number, w: number) {
  const s = new THREE.Shape();
  s.moveTo(w * 0.62, len * 0.7);
  s.lineTo(w * 0.45, len * 0.84);
  s.lineTo(0, len);
  s.lineTo(-w * 0.45, len * 0.84);
  s.lineTo(-w * 0.62, len * 0.7);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

// ---------------------------------------------------------------- round gauge

const TONES = { amber: AMBER, paper: PAPER, red: RED } as const;

export function RoundGauge({ which, index }: { which: "g1" | "g2" | "g3"; index: number }) {
  const { x, y, r } = GAUGES[which];
  const size = 512;
  const { ctx, tex } = useMemo(() => {
    const { c, ctx } = makeCanvas(size, size);
    return { ctx, tex: canvasTexture(c, 8) };
  }, []);
  const faceMat = useMemo(() => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), [tex]);
  const bezel = useMemo(() => bezelGeometry(r), [r]);
  const needle = useMemo(() => needleGeometry(r * 0.86, r * 0.035), [r]);
  const tip = useMemo(() => tipGeometry(r * 0.86, r * 0.035), [r]);
  const needleRef = useRef<THREE.Group>(null);
  const spring = useRef(new Spring(0));
  const drawn = useRef({ key: "", readout: "", tone: "", at: 0 });
  const shown = useRef<GaugeTarget | null>(null);

  useEffect(() => () => {
    tex.dispose();
    faceMat.dispose();
  }, [tex, faceMat]);

  useFrame((_, dt) => {
    const s = frame.s;
    if (!s) return;
    const target = s[which];
    const now = frame.t;
    // Redraw the face only when what it prints changes (at most ~12 times a second).
    const tone = target.tone ?? "paper";
    if (
      (drawn.current.key !== target.specKey || drawn.current.readout !== target.readout || drawn.current.tone !== tone) &&
      now - drawn.current.at > 0.08
    ) {
      drawGaugeFace(ctx, size, target.spec, target.readout, TONES[tone]);
      tex.needsUpdate = true;
      drawn.current = { key: target.specKey, readout: target.readout, tone, at: now };
      if (shown.current && shown.current.specKey !== target.specKey) spring.current.x = target.spec.min;
      shown.current = target;
    }
    // Self-test sweep on power-up, then the reading. A faint tremor keeps it alive.
    const sweep = s.boot > 0.3 && s.boot < 1.05 ? target.spec.max : null;
    const goal = sweep ?? target.value;
    const v = cockpit.reducedMotion ? (spring.current.x = target.value) : spring.current.step(goal, dt, sweep != null ? 30 : 70, sweep != null ? 9 : 11);
    const tremor = cockpit.reducedMotion ? 0 : Math.sin(now * 37 + index) * 0.0025 + Math.sin(now * 11.3 + index * 2) * 0.0015;
    if (needleRef.current) needleRef.current.rotation.z = -gaugeAngle(target.spec, v) + tremor;
    const pw = powerAt(s.boot, index);
    faceMat.color.setScalar(pw * lit(0.28));
    if (index === 1) {
      needleMat.color.set(PAPER).multiplyScalar(lit(0.12));
      needleTipMat.color.set(AMBER).multiplyScalar(lit(0.6));
    }
  });

  const clickable = which === "g1";
  return (
    <group
      position={[x, y, 0.031]}
      onPointerOver={(e) => {
        if (!clickable || !frame.s?.account) return;
        e.stopPropagation();
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => (document.body.style.cursor = "")}
      onClick={(e) => {
        const a = frame.s?.account;
        if (!clickable || !a) return;
        e.stopPropagation();
        window.location.assign(`/shadow/${a}`);
      }}
    >
      {/* mounting plate */}
      <mesh position={[0, 0, -0.002]} material={darkMetal}>
        <boxGeometry args={[r * 2.55, r * 2.55, 0.006]} />
      </mesh>
      <mesh geometry={bezel} material={bezelMat} />
      <mesh material={faceMat} position={[0, 0, 0.004]}>
        <circleGeometry args={[r, 64]} />
      </mesh>
      <group ref={needleRef} position={[0, 0, 0.01]}>
        <mesh geometry={needle} material={needleMat} />
        <mesh geometry={tip} material={needleTipMat} position={[0, 0, 0.0005]} />
      </group>
      {/* hub */}
      <mesh position={[0, 0, 0.012]} rotation={[Math.PI / 2, 0, 0]} material={bezelMat}>
        <cylinderGeometry args={[r * 0.08, r * 0.09, 0.008, 24]} />
      </mesh>
      {/* glass: a faint sheen only, no transparency sorting cost beyond one plane */}
      <mesh position={[0, 0, 0.018]}>
        <circleGeometry args={[r * 1.0, 48]} />
        <meshStandardMaterial color="#9fb3c8" transparent opacity={0.05} roughness={0.05} metalness={0.9} depthWrite={false} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------- clock (real UTC time)

export function Clock({ index }: { index: number }) {
  const { x, y, r } = GAUGES.clock;
  const tex = useMemo(() => {
    const { c, ctx } = makeCanvas(256, 256);
    const C = 128;
    ctx.fillStyle = "#0a0b0d";
    ctx.beginPath();
    ctx.arc(C, C, 122, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const major = i % 5 === 0;
      ctx.strokeStyle = major ? PAPER : "#5d636b";
      ctx.lineWidth = major ? 4 : 2;
      ctx.beginPath();
      ctx.moveTo(C + 116 * Math.cos(a), C + 116 * Math.sin(a));
      ctx.lineTo(C + (major ? 96 : 106) * Math.cos(a), C + (major ? 96 : 106) * Math.sin(a));
      ctx.stroke();
    }
    ctx.fillStyle = PAPER;
    ctx.font = mono(22);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    [12, 3, 6, 9].forEach((h, i) => {
      const a = (i / 4) * Math.PI * 2 - Math.PI / 2;
      ctx.fillText(String(h), C + 76 * Math.cos(a), C + 76 * Math.sin(a));
    });
    ctx.fillStyle = "#8b9097";
    ctx.font = mono(16);
    ctx.fillText("UTC", C, C + 40);
    return canvasTexture(c);
  }, []);
  const faceMat = useMemo(() => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), [tex]);
  const hour = useRef<THREE.Mesh>(null);
  const min = useRef<THREE.Mesh>(null);
  const sec = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const d = new Date();
    const s = d.getUTCSeconds() + d.getUTCMilliseconds() / 1000;
    const m = d.getUTCMinutes() + s / 60;
    const h = (d.getUTCHours() % 12) + m / 60;
    if (hour.current) hour.current.rotation.z = -(h / 12) * Math.PI * 2;
    if (min.current) min.current.rotation.z = -(m / 60) * Math.PI * 2;
    if (sec.current) sec.current.rotation.z = -(Math.floor(s) / 60) * Math.PI * 2;
    if (frame.s) faceMat.color.setScalar(powerAt(frame.s.boot, index) * lit(0.5));
  });
  const bezel = useMemo(() => bezelGeometry(r), [r]);
  return (
    <group position={[x, y, 0.031]}>
      <mesh geometry={bezel} material={bezelMat} />
      <mesh material={faceMat} position={[0, 0, 0.004]}>
        <circleGeometry args={[r, 48]} />
      </mesh>
      <mesh ref={hour} position={[0, 0, 0.008]} material={needleMat}>
        <planeGeometry args={[r * 0.07, r * 1.1]} />
      </mesh>
      <mesh ref={min} position={[0, 0, 0.009]} material={needleMat}>
        <planeGeometry args={[r * 0.05, r * 1.6]} />
      </mesh>
      <mesh ref={sec} position={[0, 0, 0.01]} material={needleTipMat}>
        <planeGeometry args={[r * 0.02, r * 1.75]} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------- multi-function display

export function Mfd({ index }: { index: number }) {
  const W = 640;
  const H = 480;
  const { ctx, tex } = useMemo(() => {
    const { c, ctx } = makeCanvas(W, H);
    return { ctx, tex: canvasTexture(c, 8) };
  }, []);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), [tex]);
  const band = useRef<THREE.Mesh>(null);
  const bandMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    [],
  );
  const drawnKey = useRef("");
  useFrame(() => {
    const s = frame.s;
    if (!s) return;
    // The texture is redrawn only when the content changes; the refresh band is a moving plane.
    if (drawnKey.current !== s.mfdKey) {
      drawMfd(ctx, W, H, s.mfd, 0);
      tex.needsUpdate = true;
      drawnKey.current = s.mfdKey;
    }
    mat.color.setScalar(powerAt(s.boot, index) * lit(0.45));
    if (band.current) {
      band.current.visible = !cockpit.reducedMotion;
      const f = (frame.t * 0.25) % 1;
      band.current.position.y = MFD.h / 2 - f * MFD.h;
    }
  });
  return (
    <group position={[MFD.x, MFD.y, 0.031]}>
      <mesh material={darkMetal} position={[0, 0, 0]}>
        <boxGeometry args={[MFD.w + 0.05, MFD.h + 0.05, 0.016]} />
      </mesh>
      <mesh material={mat} position={[0, 0, 0.0085]}>
        <planeGeometry args={[MFD.w, MFD.h]} />
      </mesh>
      <mesh ref={band} material={bandMat} position={[0, 0, 0.009]}>
        <planeGeometry args={[MFD.w, MFD.h * 0.06]} />
      </mesh>
      {/* bezel buttons along the bottom edge */}
      {Array.from({ length: 5 }, (_, i) => (
        <mesh key={i} position={[-MFD.w / 2 + 0.03 + i * ((MFD.w - 0.06) / 4), -MFD.h / 2 - 0.016, 0.01]} material={bezelMat}>
          <boxGeometry args={[0.03, 0.012, 0.008]} />
        </mesh>
      ))}
    </group>
  );
}

// ---------------------------------------------------------------- annunciator lamps

const LAMP_COLOR: Record<(typeof LAMPS.order)[number], string> = {
  shadow: PAPER,
  fork: AMBER,
  watching: AMBER,
  armed: AMBER,
  deployed: "#9fd0b0",
  liq: RED,
};

export function Lamps({ index }: { index: number }) {
  const glow = useMemo(() => glowTexture(), []);
  const items = useMemo(
    () =>
      LAMPS.order.map((k, i) => {
        const col = i % LAMPS.cols;
        const row = Math.floor(i / LAMPS.cols);
        const tex = annunciatorTexture(LAMPS.labels[k], LAMP_COLOR[k]);
        return {
          k,
          x: LAMPS.x + (col - (LAMPS.cols - 1) / 2) * LAMPS.gapX,
          y: LAMPS.y - row * LAMPS.gapY,
          mat: new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }),
          glowMat: new THREE.SpriteMaterial({ map: glow, color: LAMP_COLOR[k], transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
          level: 0,
        };
      }),
    [glow],
  );
  useFrame((_, dt) => {
    const s = frame.s;
    if (!s) return;
    const pw = powerAt(s.boot, index);
    for (const it of items) {
      // WATCHING breathes slowly; the rest are on or off.
      const on = s.lamps[it.k] ? (it.k === "watching" && !cockpit.reducedMotion ? 0.62 + 0.38 * Math.sin(frame.t * 2.2) : 1) : 0;
      // Incandescent-ish: lights up fast, fades slower.
      it.level += (on - it.level) * Math.min(1, dt * (on ? 28 : 9));
      const l = 0.16 + it.level * 0.84;
      it.mat.color.setScalar(l * Math.max(pw, 0.3) * (l > 0.5 ? lit(1.2) : 1));
      it.glowMat.opacity = it.level * 0.55 * pw;
    }
  });
  return (
    <group position={[0, 0, 0.032]}>
      {items.map((it) => (
        <group key={it.k} position={[it.x, it.y, 0]}>
          <mesh material={darkMetal} position={[0, 0, -0.002]}>
            <boxGeometry args={[LAMPS.w + 0.008, LAMPS.h + 0.008, 0.008]} />
          </mesh>
          <mesh material={it.mat} position={[0, 0, 0.0025]}>
            <planeGeometry args={[LAMPS.w, LAMPS.h]} />
          </mesh>
          <sprite material={it.glowMat} position={[0, 0, 0.02]} scale={[LAMPS.w * 1.8, LAMPS.h * 3, 1]} />
        </group>
      ))}
    </group>
  );
}

// ---------------------------------------------------------------- data link lamps (real source status)

export function LinkLamps({ live }: { live: boolean[] }) {
  return (
    <group position={[0, 0, 0.032]}>
      {LINK_LAMPS.labels.map((_, i) => (
        <mesh key={i} position={[LINK_LAMPS.x, LINK_LAMPS.y0 - i * LINK_LAMPS.step, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.012, 0.014, 0.01, 20]} />
          <meshBasicMaterial color={live[i] ? AMBER : "#3a2a12"} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

// ---------------------------------------------------------------- toggle switches (hover flips them)

export function Switches() {
  const n = SWITCHES.labels.length;
  const levers = useRef<THREE.InstancedMesh>(null);
  const bases = useRef<THREE.InstancedMesh>(null);
  const state = useRef(Array.from({ length: n }, (_, i) => ({ up: i % 3 !== 2, a: i % 3 !== 2 ? 1 : -1 })));
  const tmp = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    if (!bases.current) return;
    for (let i = 0; i < n; i++) {
      tmp.position.set(SWITCHES.x0 + i * SWITCHES.step, SWITCHES.y, 0.034);
      tmp.rotation.set(Math.PI / 2, 0, 0);
      tmp.updateMatrix();
      bases.current.setMatrixAt(i, tmp.matrix);
    }
    bases.current.instanceMatrix.needsUpdate = true;
  }, [n, tmp]);

  useFrame((_, dt) => {
    if (!levers.current) return;
    for (let i = 0; i < n; i++) {
      const st = state.current[i];
      st.a += ((st.up ? 1 : -1) - st.a) * Math.min(1, dt * 22);
      tmp.position.set(SWITCHES.x0 + i * SWITCHES.step, SWITCHES.y, 0.04);
      tmp.rotation.set(Math.PI / 2 + st.a * 0.42, 0, 0);
      tmp.translateY(0.016);
      tmp.updateMatrix();
      levers.current.setMatrixAt(i, tmp.matrix);
    }
    levers.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={bases} args={[undefined, undefined, n]} material={bezelMat}>
        <cylinderGeometry args={[0.016, 0.018, 0.012, 20]} />
      </instancedMesh>
      <instancedMesh
        ref={levers}
        args={[undefined, undefined, n]}
        onPointerOver={(e) => {
          e.stopPropagation();
          if (e.instanceId == null) return;
          const st = state.current[e.instanceId];
          st.up = !st.up;
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => (document.body.style.cursor = "")}
      >
        <cylinderGeometry args={[0.0045, 0.006, 0.034, 12]} />
        <meshStandardMaterial color="#c9ccd0" metalness={0.9} roughness={0.25} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------- preset selector knob

export function PresetKnob() {
  const labels = useMemo(() => placardTexture(["CONS  BAL  AGGR"], { w: 512, h: 64, bg: "#1b1e21" }), []);
  return (
    <group position={[KNOB.x, KNOB.y, 0.031]}>
      <mesh position={[0, KNOB.r + 0.022, 0.001]}>
        <planeGeometry args={[0.15, 0.019]} />
        <meshBasicMaterial map={labels} toneMapped={false} color="#bbbbbb" />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.012]}>
        <cylinderGeometry args={[KNOB.r, KNOB.r * 1.08, 0.024, 32]} />
        <meshStandardMaterial color="#1c1f22" metalness={0.4} roughness={0.5} />
      </mesh>
      {/* pointer to CONS: the preset every number on this page uses */}
      <mesh position={[-0.014, 0.012, 0.0245]} rotation={[0, 0, 0.85]}>
        <planeGeometry args={[0.005, 0.03]} />
        <meshBasicMaterial color={AMBER} toneMapped={false} />
      </mesh>
    </group>
  );
}
