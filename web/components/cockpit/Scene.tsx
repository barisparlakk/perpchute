"use client";

import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Cockpit } from "./Cockpit";
import { frame } from "./Instruments";
import { Outside } from "./Outside";
import { computeFrame } from "./state";
import { cockpit, RESCUE_TIMELINE as T } from "./store";
import { readFonts } from "./textures";
import type { CockpitData } from "./types";

type V3 = [number, number, number];
interface Shot {
  pos: V3;
  look: V3;
}

/** Camera stops for the four tour stations (desktop framing; phones pull back). */
const STATIONS: Shot[] = [
  { pos: [0.5, 1.4, 1.95], look: [0.04, 0.93, -0.25] }, // 0 hero: the whole panel and the night outside
  { pos: [-0.4, 1.12, 0.98], look: [-0.5, 0.88, 0.0] }, // 1 at risk: the primary gauges
  { pos: [0.28, 1.08, 1.12], look: [0.0, 0.6, 0.22] }, // 2 rescue: the ripcord on the console
  { pos: [0.0, 1.43, 1.3], look: [0.0, 1.3, -1.0] }, // 3 replay: the HUD with the open chute, night beyond
];
/** Portrait phones: tighter on the centre of the panel (sides crop), copy sits below. */
const PHONE_STATIONS: Shot[] = [
  { pos: [0.0, 1.4, 2.0], look: [-0.02, 1.0, 0.0] },
  { pos: [-0.36, 1.12, 1.0], look: [-0.45, 0.88, 0.0] },
  { pos: [0.12, 1.12, 1.25], look: [0.0, 0.6, 0.25] },
  { pos: [0.0, 1.43, 1.35], look: [0.0, 1.52, -1.0] },
];
/** The chute opens on the HUD: the camera rises to it during the deploy. */
const HUD_SHOT: Shot = { pos: [0.1, 1.4, 0.88], look: [0.04, 1.38, 0.0] };
const PHONE_HUD_SHOT: Shot = { pos: [0.0, 1.4, 1.05], look: [0.0, 1.68, 0.0] };
const SCORE_SHOT: Shot = { pos: [0.0, 1.1, 1.08], look: [-0.12, 0.86, 0.0] };

const v = (a: V3) => new THREE.Vector3(...a);
const smooth = (t: number) => t * t * (3 - 2 * t);

function lerpShot(a: Shot, b: Shot, t: number, outPos: THREE.Vector3, outLook: THREE.Vector3) {
  outPos.copy(v(a.pos)).lerp(v(b.pos), t);
  outLook.copy(v(a.look)).lerp(v(b.look), t);
}

function Driver({ data, onFirstFrame }: { data: CockpitData; onFirstFrame: () => void }) {
  const bootStart = useRef(-1);
  const fired = useRef(false);
  useFrame(() => {
    const now = performance.now();
    if (bootStart.current < 0) bootStart.current = now;
    frame.t = now / 1000;
    frame.s = computeFrame(data, now, cockpit.reducedMotion ? now - 5000 : bootStart.current);
    if (!fired.current) {
      fired.current = true;
      requestAnimationFrame(onFirstFrame);
    }
  });
  return null;
}

function CameraRig({ phone }: { phone: boolean }) {
  const { camera, size } = useThree();
  const pos = useMemo(() => new THREE.Vector3(...STATIONS[0].pos), []);
  const look = useMemo(() => new THREE.Vector3(...STATIONS[0].look), []);
  const tPos = useMemo(() => new THREE.Vector3(), []);
  const tLook = useMemo(() => new THREE.Vector3(), []);
  const sPos = useMemo(() => new THREE.Vector3(), []);
  const sLook = useMemo(() => new THREE.Vector3(), []);
  const first = useRef(true);

  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = phone ? 62 : 44;
    // Desktop: push the cockpit to the right so the copy on the left has room. Phone: lift it above the copy.
    if (phone) cam.setViewOffset(size.width, size.height, 0, size.height * 0.27, size.width, size.height);
    else cam.setViewOffset(size.width, size.height, -size.width * 0.17, 0, size.width, size.height);
    cam.updateProjectionMatrix();
  }, [camera, size, phone]);

  useFrame((_, dt) => {
    const p = Math.min(3, Math.max(0, cockpit.progress));
    const i = Math.min(2, Math.floor(p));
    const st = phone ? PHONE_STATIONS : STATIONS;
    lerpShot(st[i], st[i + 1], smooth(p - i), tPos, tLook);

    // During the rescue the camera follows the action: handle → canopy → score gauge.
    const s = frame.s;
    const near2 = Math.max(0, 1 - Math.abs(p - 2) * 2.5);
    if (s && s.rescueMs >= 0 && near2 > 0 && !cockpit.reducedMotion) {
      const r = s.rescueMs;
      const up = smooth(Math.min(1, Math.max(0, (r - T.canopyStart + 200) / 700))) * (1 - smooth(Math.min(1, Math.max(0, (r - T.canopyOpen - 300) / 900))));
      const toScore = smooth(Math.min(1, Math.max(0, (r - T.canopyOpen - 300) / 900)));
      lerpShot(st[2], SCORE_SHOT, toScore, sPos, sLook);
      const cs = phone ? PHONE_HUD_SHOT : HUD_SHOT;
      sPos.lerp(v(cs.pos), up);
      sLook.lerp(v(cs.look), up);
      tPos.lerp(sPos, near2);
      tLook.lerp(sLook, near2);
    }

    if (!cockpit.reducedMotion) {
      tPos.x += cockpit.pointer.x * 0.05 + Math.sin(frame.t * 0.37) * 0.008;
      tPos.y += cockpit.pointer.y * 0.03 + Math.sin(frame.t * 0.53) * 0.006;
    }
    const k = cockpit.reducedMotion || first.current ? 1 : 1 - Math.exp(-dt * 3.2);
    first.current = false;
    pos.lerp(tPos, k);
    look.lerp(tLook, k);
    camera.position.copy(pos);
    camera.lookAt(look);
  });
  return null;
}

/**
 * Bloom: only what is brighter than 1 in linear HDR spills light (instrument faces, lamps, the flood strip,
 * the HUD), so the lit glass and screens glow without washing out the panel. Renders at half resolution.
 */
function Bloom({ msaa }: { msaa: boolean }) {
  const { gl, scene, camera, size } = useThree();
  const dpr = useThree((s) => s.viewport.dpr);
  const composer = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: msaa ? 4 : 0 });
    const c = new EffectComposer(gl, rt);
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.55, 1.0));
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera, msaa]);
  useEffect(() => {
    composer.setPixelRatio(dpr);
    composer.setSize(size.width, size.height);
  }, [composer, size, dpr]);
  useEffect(() => {
    cockpit.glow = 2.2;
    return () => {
      cockpit.glow = 1;
      composer.dispose();
    };
  }, [composer]);
  // Priority 1 takes over rendering from R3F.
  useFrame((_, dt) => composer.render(dt), 1);
  return null;
}

/** Soft studio reflections, kept dim for a night cockpit: metal and clear coat pick up real highlights. */
function Env() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.32;
    return () => {
      scene.environment = null;
      env.dispose();
      pmrem.dispose();
      room.dispose?.();
    };
  }, [gl, scene]);
  return null;
}

export default function Scene({
  data,
  phone,
  lowPower,
  active,
  onReady,
}: {
  data: CockpitData;
  /** Narrow viewport: portrait framing (matches the md breakpoint of the copy). */
  phone: boolean;
  /** Touch device or narrow viewport: lower resolution, no MSAA, fewer particles. */
  lowPower: boolean;
  active: boolean;
  onReady: () => void;
}) {
  // Phones render at DPR 1 (a 390×844 canvas is cheap; lower looks soft). Desktops adapt between 0.75 and 1.5.
  const maxDpr = lowPower ? 1 : 1.5;
  // Weak devices shed the bloom pass first, then resolution (phones bottom out at 0.85, desktops at 0.75).
  const minDpr = lowPower ? 0.85 : 0.75;
  // Start measuring only after the scene has settled, so the load stall doesn't count as a slow device.
  const [monitor, setMonitor] = useState(false);
  const [bloom, setBloom] = useState(true);
  const [dpr, setDpr] = useState(Math.min(maxDpr, typeof window !== "undefined" ? window.devicePixelRatio : 1));
  useEffect(() => {
    readFonts();
    // Faces drawn before Geist finished loading get redrawn once it is in.
    document.fonts?.ready.then(() => readFonts());
  }, []);
  return (
    <Canvas
      dpr={dpr}
      frameloop={active ? "always" : "never"}
      gl={{ antialias: !lowPower, powerPreference: "high-performance", alpha: false, stencil: false }}
      camera={{ fov: 44, near: 0.02, far: 400, position: STATIONS[0].pos }}
      onCreated={({ gl }) => {
        gl.setClearColor("#0e1012");
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.05;
        if (process.env.NODE_ENV !== "production") Object.assign(window, { __cockpitGl: gl, __cockpit: cockpit });
      }}
    >
      {monitor && (
        <PerformanceMonitor
          onDecline={() => {
            if (bloom) setBloom(false);
            else setDpr((d) => Math.max(minDpr, Math.round((d - 0.25) * 100) / 100));
          }}
          onIncline={() => setDpr((d) => Math.min(maxDpr, d + 0.25))}
          flipflops={3}
          onFallback={() => {
            setDpr(minDpr);
            setBloom(false);
          }}
        />
      )}
      <Driver
        data={data}
        onFirstFrame={() => {
          onReady();
          setTimeout(() => setMonitor(true), 2500);
        }}
      />
      {bloom && <Bloom msaa={!lowPower} />}
      <Env />
      <CameraRig phone={phone} />
      <ambientLight intensity={0.22} color="#9aa6b8" />
      <hemisphereLight args={["#34404f", "#120d08", 0.6]} />
      {/* moonlight from outside, cold, through the windshield */}
      <directionalLight position={[-3, 6, -8]} intensity={0.35} color="#a9bbd6" />
      <Cockpit data={data} light={lowPower} />
      <Outside prices={data.horizon} light={lowPower} />
    </Canvas>
  );
}
