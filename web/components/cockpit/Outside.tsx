"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { frame } from "./Instruments";
import { cockpit } from "./store";

// ---------------------------------------------------------------- sky dome

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const skyFrag = /* glsl */ `
varying vec3 vDir;
void main() {
  float y = vDir.y;
  vec3 top = vec3(0.012, 0.016, 0.026);
  vec3 mid = vec3(0.035, 0.035, 0.045);
  vec3 glow = vec3(0.16, 0.085, 0.03);
  vec3 col = mix(mid, top, smoothstep(0.02, 0.55, y));
  col += glow * exp(-abs(y - 0.01) * 28.0) * 0.9;
  col = mix(col, vec3(0.008, 0.009, 0.011), smoothstep(0.0, -0.06, y));
  gl_FragColor = vec4(col, 1.0);
}`;

function Sky() {
  return (
    <mesh renderOrder={-10}>
      <sphereGeometry args={[150, 32, 16]} />
      <shaderMaterial vertexShader={skyVert} fragmentShader={skyFrag} side={THREE.BackSide} depthWrite={false} />
    </mesh>
  );
}

// ---------------------------------------------------------------- stars (twinkle in the shader, no CPU work)

const starVert = /* glsl */ `
uniform float uTime;
attribute float aSize;
attribute float aPhase;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = 0.65 + 0.35 * sin(uTime * (0.8 + aPhase) + aPhase * 30.0);
  vA = tw * smoothstep(0.0, 0.12, normalize(position).y);
  gl_PointSize = aSize;
}`;
const starFrag = /* glsl */ `
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.0, d) * vA;
  gl_FragColor = vec4(vec3(0.92, 0.9, 0.85), a);
}`;

function Stars({ count }: { count: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const u = Math.random() * Math.PI * 2;
      const y = 0.03 + Math.pow(Math.random(), 0.8) * 0.97;
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(u) * r * 120, y * 120, Math.sin(u) * r * 120], i * 3);
      size[i] = 1 + Math.pow(Math.random(), 4) * 2.6;
      phase[i] = Math.random();
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    return g;
  }, [count]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: starVert,
        fragmentShader: starFrag,
        uniforms: { uTime: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  useFrame(() => {
    mat.uniforms.uTime.value = cockpit.reducedMotion ? 0 : frame.t;
  });
  return <points geometry={geo} material={mat} renderOrder={-9} />;
}

// ---------------------------------------------------------------- ridges: the near one is a real SOL price line

function ridgeHeights(prices: number[], n: number): number[] {
  if (prices.length >= 8) {
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    return Array.from({ length: n }, (_, i) => {
      const f = (i / (n - 1)) * (prices.length - 1);
      const a = Math.floor(f);
      const b = Math.min(prices.length - 1, a + 1);
      const v = prices[a] + (prices[b] - prices[a]) * (f - a);
      return (v - lo) / (hi - lo || 1);
    });
  }
  // No candles: a plain ridge, so the view still has a skyline.
  return Array.from({ length: n }, (_, i) => 0.5 + 0.3 * Math.sin(i * 0.11) + 0.15 * Math.sin(i * 0.37 + 1));
}

function Ridge({ heights, z, width, base, amp, fill, line, lineOpacity }: { heights: number[]; z: number; width: number; base: number; amp: number; fill: string; line: string; lineOpacity: number }) {
  const { fillGeo, lineGeo } = useMemo(() => {
    const n = heights.length;
    const top: number[] = [];
    const verts: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = -width / 2 + (i / (n - 1)) * width;
      const y = base + heights[i] * amp;
      top.push(x, y, z);
      verts.push(x, y, z, x, base - 30, z);
    }
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    fg.setIndex(idx);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(top, 3));
    return { fillGeo: fg, lineGeo: lg };
  }, [heights, z, width, base, amp]);
  const lineObj = useMemo(() => new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: line, transparent: true, opacity: lineOpacity })), [lineGeo, line, lineOpacity]);
  return (
    <group>
      <mesh geometry={fillGeo} renderOrder={-8}>
        <meshBasicMaterial color={fill} side={THREE.DoubleSide} />
      </mesh>
      <primitive object={lineObj} />
    </group>
  );
}

/** Scattered warm ground lights below the ridge: a town at night. */
function GroundLights({ count }: { count: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const cluster = Math.floor(Math.random() * 5);
      const cx = -40 + cluster * 20 + (Math.random() - 0.5) * 14;
      pos.set([cx, -3.0 - Math.random() * 1.4, -26 - Math.random() * 14], i * 3);
      size[i] = 1 + Math.random() * 1.5;
      phase[i] = Math.random();
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    return g;
  }, [count]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          uniform float uTime; attribute float aSize; attribute float aPhase; varying float vA;
          void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
            vA = 0.55 + 0.45 * sin(uTime * 0.6 + aPhase * 40.0); gl_PointSize = aSize; }`,
        fragmentShader: /* glsl */ `
          varying float vA; void main(){ float d = length(gl_PointCoord - 0.5);
            gl_FragColor = vec4(1.0, 0.68, 0.3, smoothstep(0.5, 0.0, d) * vA * 0.8); }`,
        uniforms: { uTime: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  useFrame(() => {
    mat.uniforms.uTime.value = cockpit.reducedMotion ? 0 : frame.t;
  });
  return <points geometry={geo} material={mat} renderOrder={-7} />;
}

export function Outside({ prices, light }: { prices: number[]; light: boolean }) {
  const near = useMemo(() => ridgeHeights(prices, 180), [prices]);
  const far = useMemo(() => Array.from({ length: 120 }, (_, i) => 0.5 + 0.35 * Math.sin(i * 0.07 + 2) + 0.2 * Math.sin(i * 0.23)), []);
  const drift = useRef<THREE.Group>(null);
  useFrame(() => {
    if (drift.current && !cockpit.reducedMotion) drift.current.position.x = Math.sin(frame.t * 0.03) * 3;
  });
  return (
    <group>
      <Sky />
      <Stars count={light ? 700 : 1600} />
      <group ref={drift}>
        <Ridge heights={far} z={-95} width={260} base={-3} amp={4.5} fill="#07080b" line="#5d636b" lineOpacity={0.25} />
        <Ridge heights={near} z={-48} width={150} base={-3.4} amp={3.2} fill="#050608" line="#f2a93b" lineOpacity={0.5} />
        <GroundLights count={light ? 120 : 320} />
      </group>
    </group>
  );
}

// ---------------------------------------------------------------- canopy (shader-driven deploy and billow)

const canopyVert = /* glsl */ `
uniform float uOpen;
uniform float uTime;
varying vec3 vN;
varying float vAng;
varying float vH;
void main() {
  vec3 p = position;
  float ang = atan(p.z, p.x);
  float h = clamp(p.y / 1.6, 0.0, 1.0);
  // packed: a narrow streamer; open: full dome. Gores bulge between the lines.
  float spread = mix(0.06, 1.0, uOpen);
  float gore = abs(sin(ang * 8.0));
  float billow = 1.0 + 0.06 * gore * uOpen + 0.035 * sin(uTime * 2.1 + ang * 3.0) * uOpen;
  p.xz *= spread * billow;
  p.y = mix(p.y * 2.4 - 1.2, p.y, uOpen) + 0.05 * sin(uTime * 1.7 + ang * 2.0) * uOpen * (1.0 - h);
  vN = normalize(normalMatrix * normal);
  vAng = ang;
  vH = h;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const canopyFrag = /* glsl */ `
uniform float uOpen;
varying vec3 vN;
varying float vAng;
varying float vH;
void main() {
  float g = floor((vAng / 6.28318 + 0.5) * 16.0);
  vec3 a = vec3(0.95, 0.66, 0.23);
  vec3 b = vec3(0.13, 0.14, 0.16);
  vec3 col = mod(g, 2.0) < 1.0 ? a : b;
  float seam = smoothstep(0.02, 0.0, abs(fract((vAng / 6.28318 + 0.5) * 16.0) - 0.0));
  col *= 0.35 + 0.65 * clamp(vN.y * 0.6 + 0.5, 0.0, 1.0);
  col = mix(col, vec3(0.05), seam * 0.6);
  // vent at the apex
  col *= smoothstep(0.97, 0.93, vH);
  if (!gl_FrontFacing) col *= 0.45; // inside of the dome
  gl_FragColor = vec4(col, smoothstep(0.0, 0.15, uOpen));
}`;

export function Canopy() {
  const group = useRef<THREE.Group>(null);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: canopyVert,
        fragmentShader: canopyFrag,
        uniforms: { uOpen: { value: 0 }, uTime: { value: 0 } },
        side: THREE.DoubleSide,
        transparent: true,
      }),
    [],
  );
  const lines = useMemo(() => {
    const pts: number[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      pts.push(Math.cos(a) * 1.57, 0.32, Math.sin(a) * 1.57, 0, -3.4, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);
  const lineMat = useMemo(() => new THREE.LineBasicMaterial({ color: "#c9c3b6", transparent: true, opacity: 0 }), []);
  useFrame(() => {
    const s = frame.s;
    const open = s?.canopy ?? 0;
    mat.uniforms.uOpen.value = open;
    mat.uniforms.uTime.value = cockpit.reducedMotion ? 0 : frame.t;
    lineMat.opacity = open * 0.55;
    if (group.current) {
      group.current.visible = open > 0.001;
      // rises out of the nose, then hangs high and sways
      const e = open;
      group.current.position.set(Math.sin(frame.t * 0.5) * 0.25 * e, 1.5 + e * 1.9, -1.6 - e * 7.4);
      group.current.rotation.z = Math.sin(frame.t * 0.6) * 0.05 * e;
      group.current.rotation.x = -0.25 + 0.1 * e;
      const sc = 0.4 + 1.0 * e;
      group.current.scale.setScalar(sc);
    }
  });
  return (
    <group ref={group} visible={false}>
      <mesh material={mat}>
        <sphereGeometry args={[1.6, 64, 18, 0, Math.PI * 2, 0, Math.PI / 2.3]} />
      </mesh>
      <lineSegments geometry={lines} material={lineMat} />
    </group>
  );
}
