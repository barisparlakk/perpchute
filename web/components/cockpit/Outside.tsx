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
