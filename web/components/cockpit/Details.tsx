"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { frame } from "./Instruments";
import { GAUGES } from "./layout";
import { cockpit } from "./store";
import { canvasTexture, makeCanvas, mono } from "./textures";

const hoodMat = new THREE.MeshStandardMaterial({ color: "#0d0f11", metalness: 0.3, roughness: 0.8, side: THREE.DoubleSide });
const ribMat = new THREE.MeshStandardMaterial({ color: "#17191c", metalness: 0.5, roughness: 0.6 });

/** Light shrouds over each round gauge, like the eyebrows on a real panel. Rides on the panel group. */
export function GaugeHoods() {
  return (
    <group>
      {[GAUGES.g1, GAUGES.g2, GAUGES.g3, GAUGES.clock].map((g, i) => (
        <mesh key={i} position={[g.x, g.y, 0.03]} rotation={[Math.PI / 2, 0, 0]} material={hoodMat}>
          <cylinderGeometry args={[g.r * 1.2, g.r * 1.2, 0.05, 40, 1, true, -Math.PI * 0.62, Math.PI * 1.24]} />
        </mesh>
      ))}
    </group>
  );
}

/** Standby compass on the glare shield: the card floats and settles, as they do. */
export function Compass() {
  const card = useRef<THREE.Mesh>(null);
  const tex = useMemo(() => {
    const W = 512;
    const { c, ctx } = makeCanvas(W, 64);
    ctx.fillStyle = "#e9e4d6";
    ctx.fillRect(0, 0, W, 64);
    ctx.fillStyle = "#111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const marks = ["N", "3", "6", "E", "12", "15", "S", "21", "24", "W", "30", "33"];
    for (let i = 0; i < 72; i++) {
      const x = (i / 72) * W;
      ctx.fillRect(x, 0, 1.5, i % 6 === 0 ? 18 : 9);
      if (i % 6 === 0) {
        ctx.font = mono(i % 18 === 0 ? 26 : 20);
        ctx.fillText(marks[i / 6], x, 42);
      }
    }
    const t = canvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    return t;
  }, []);
  useFrame(() => {
    if (!card.current) return;
    const t = frame.t;
    const sway = cockpit.reducedMotion ? 0 : Math.sin(t * 0.7) * 0.12 + Math.sin(t * 1.9) * 0.04 + cockpit.pointer.x * 0.08;
    card.current.rotation.y = 2.1 + sway;
  });
  return (
    <group position={[0.74, 1.27, 0.02]}>
      {/* housing */}
      <mesh position={[0, -0.02, 0]}>
        <boxGeometry args={[0.14, 0.05, 0.1]} />
        <meshStandardMaterial color="#141619" roughness={0.6} metalness={0.4} />
      </mesh>
      <mesh ref={card} position={[0, 0.028, 0]}>
        <cylinderGeometry args={[0.045, 0.045, 0.034, 40, 1, true]} />
        <meshBasicMaterial map={tex} toneMapped={false} side={THREE.DoubleSide} color="#9c968a" />
      </mesh>
      {/* lubber line */}
      <mesh position={[0, 0.03, 0.047]}>
        <planeGeometry args={[0.003, 0.04]} />
        <meshBasicMaterial color="#e5534b" toneMapped={false} />
      </mesh>
      {/* glass bowl front */}
      <mesh position={[0, 0.028, 0.0]} rotation={[0, 0, 0]}>
        <cylinderGeometry args={[0.05, 0.05, 0.05, 32, 1, true, -Math.PI / 2, Math.PI]} />
        <meshStandardMaterial color="#a8b8c8" transparent opacity={0.08} roughness={0.05} metalness={0.9} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.06, 0]}>
        <boxGeometry args={[0.12, 0.012, 0.09]} />
        <meshStandardMaterial color="#141619" roughness={0.6} metalness={0.4} />
      </mesh>
    </group>
  );
}

/** Airframe ribs along both side walls, and quilted wall padding. */
export function Ribs() {
  const n = 6;
  const ref = useRef<THREE.InstancedMesh>(null);
  const placed = useRef(false);
  const pad = useMemo(() => {
    const { c, ctx } = makeCanvas(256, 256);
    ctx.fillStyle = "#101214";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = "rgba(0,0,0,.7)";
    ctx.lineWidth = 3;
    for (let i = -256; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 256, 256);
      ctx.moveTo(i + 256, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(255,255,255,.05)";
    ctx.lineWidth = 1;
    for (let i = -256; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i + 3, 0);
      ctx.lineTo(i + 259, 256);
      ctx.stroke();
    }
    const t = canvasTexture(c, 4);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 2);
    return t;
  }, []);
  useFrame(() => {
    if (placed.current || !ref.current) return;
    const o = new THREE.Object3D();
    let k = 0;
    for (const side of [-1, 1]) {
      for (let i = 0; i < n / 2; i++) {
        o.position.set(side * 1.36, 1.05, 0.0 + i * 0.45);
        o.rotation.set(0, 0, side * 0.04);
        o.updateMatrix();
        ref.current.setMatrixAt(k++, o.matrix);
      }
    }
    ref.current.instanceMatrix.needsUpdate = true;
    placed.current = true;
  });
  return (
    <group>
      <instancedMesh ref={ref} args={[undefined, undefined, n]} material={ribMat}>
        <boxGeometry args={[0.05, 1.3, 0.05]} />
      </instancedMesh>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 1.365, 0.75, 0.55]} rotation={[0, -side * Math.PI / 2, 0]}>
          <planeGeometry args={[1.4, 0.55]} />
          <meshStandardMaterial map={pad} roughness={0.95} />
        </mesh>
      ))}
    </group>
  );
}

/** Windshield glass: a faint reflection of the panel glow at the bottom, a wiper parked on the sill. */
export function Windshield() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uTime: { value: 0 } },
        vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          varying vec2 vUv; uniform float uTime;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
          void main(){
            float glow = smoothstep(0.35, 0.0, vUv.y) * 0.10;
            float edge = smoothstep(0.08, 0.0, min(vUv.x, 1.0 - vUv.x)) * 0.05;
            // fine scratches catch the light
            float s = step(0.9985, h(floor(vUv * vec2(900.0, 6.0)))) * 0.10;
            vec3 col = vec3(1.0, 0.72, 0.36) * glow + vec3(0.6, 0.7, 0.8) * (edge + s);
            gl_FragColor = vec4(col, glow + edge + s);
          }`,
      }),
    [],
  );
  return (
    <group>
      {[-1, 1].map((side) => (
        <mesh key={side} material={mat} position={[side * 0.6, 1.58, 0.06]} rotation={[-0.68, side * -0.12, 0]}>
          <planeGeometry args={[1.18, 0.86]} />
        </mesh>
      ))}
      {/* wipers */}
      {[-0.55, 0.62].map((x) => (
        <group key={x} position={[x, 1.245, -0.2]} rotation={[-0.68, 0, 0]}>
          <mesh position={[0, 0.0, 0]} rotation={[0, 0, Math.PI / 2 - 0.05]}>
            <boxGeometry args={[0.012, 0.62, 0.012]} />
            <meshStandardMaterial color="#0c0d0f" roughness={0.7} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Dust drifting through the amber flood light. Points on the GPU; the CPU does nothing per frame. */
export function Dust({ count }: { count: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3);
    const ph = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      p.set([(Math.random() - 0.5) * 2.0, 0.6 + Math.random() * 0.75, -0.05 + Math.random() * 0.9], i * 3);
      ph[i] = Math.random() * 100;
    }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("aPhase", new THREE.BufferAttribute(ph, 1));
    return g;
  }, [count]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
        vertexShader: /* glsl */ `
          uniform float uTime; uniform float uPx; attribute float aPhase; varying float vA;
          void main(){
            vec3 p = position;
            p.x += sin(uTime * 0.13 + aPhase) * 0.08;
            p.y += mod(uTime * 0.012 + aPhase * 0.01, 0.2) - 0.1 + sin(uTime * 0.21 + aPhase * 2.0) * 0.03;
            p.z += cos(uTime * 0.11 + aPhase) * 0.06;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            // only motes inside the light cone under the glare shield catch the light
            float lit = smoothstep(1.25, 0.9, p.y) * smoothstep(0.55, 0.95, p.y) * smoothstep(1.2, 0.3, abs(p.x));
            vA = lit * (0.4 + 0.6 * sin(uTime * 0.7 + aPhase * 7.0) * 0.5 + 0.3);
            gl_PointSize = uPx * (2.2 / -mv.z);
          }`,
        fragmentShader: /* glsl */ `
          varying float vA; void main(){ float d = length(gl_PointCoord - 0.5);
            gl_FragColor = vec4(1.0, 0.8, 0.5, smoothstep(0.5, 0.1, d) * vA * 0.5); }`,
      }),
    [],
  );
  useFrame((state) => {
    mat.uniforms.uTime.value = cockpit.reducedMotion ? 0 : frame.t;
    mat.uniforms.uPx.value = state.viewport.dpr * 1.6;
  });
  return <points geometry={geo} material={mat} />;
}

/** Sidestick on the left console: leans with the pointer a little. */
export function Sidestick() {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!g.current || cockpit.reducedMotion) return;
    g.current.rotation.z += (-cockpit.pointer.x * 0.12 - g.current.rotation.z) * 0.05;
    g.current.rotation.x += (cockpit.pointer.y * 0.1 - g.current.rotation.x) * 0.05;
  });
  return (
    <group position={[-1.12, 0.63, 0.72]}>
      <mesh>
        <cylinderGeometry args={[0.05, 0.06, 0.02, 24]} />
        <meshStandardMaterial color="#0c0d0f" roughness={0.9} />
      </mesh>
      <group ref={g}>
        <mesh position={[0, 0.07, 0]}>
          <cylinderGeometry args={[0.012, 0.014, 0.14, 12]} />
          <meshStandardMaterial color="#2a2e33" metalness={0.7} roughness={0.35} />
        </mesh>
        <mesh position={[0, 0.17, 0.005]} rotation={[0.2, 0, 0]}>
          <capsuleGeometry args={[0.026, 0.07, 6, 14]} />
          <meshStandardMaterial color="#141618" roughness={0.75} />
        </mesh>
        <mesh position={[0, 0.215, 0.02]}>
          <boxGeometry args={[0.014, 0.008, 0.014]} />
          <meshBasicMaterial color="#e5534b" toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

