"use client";

import { RoundedBox } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Compass, Dust, GaugeHoods, Ribs, Sidestick, Windshield } from "./Details";
import { Hud } from "./Hud";
import { carbonTop, graphite, graphiteDeep } from "./materials";
import { Clock, frame, Lamps, LinkLamps, lit, Mfd, powerAt, PresetKnob, RoundGauge, Switches } from "./Instruments";
import { GAUGES, LAMPS, LINK_LAMPS, MFD, PANEL, SWITCHES, toPx } from "./layout";
import { cockpit, pullRipcord } from "./store";
import { AMBER, canvasTexture, glowTexture, makeCanvas, mono, MUTE, PAPER, placardTexture, stripeTexture } from "./textures";
import type { CockpitData } from "./types";

// ---------------------------------------------------------------- materials

const shell = graphite;
const shellDark = graphiteDeep;
const fabric = new THREE.MeshStandardMaterial({ color: "#0f1113", metalness: 0, roughness: 1 });
const frameMetal = new THREE.MeshStandardMaterial({ color: "#1a1d21", metalness: 0.6, roughness: 0.45 });
const screwMat = new THREE.MeshStandardMaterial({ color: "#5a6068", metalness: 0.9, roughness: 0.3 });

// ---------------------------------------------------------------- panel silkscreen

function panelTexture() {
  const cw = 2048;
  const ch = Math.round((cw * PANEL.h) / PANEL.w);
  const { c, ctx } = makeCanvas(cw, ch);
  // base: painted metal, faint vertical brushing
  ctx.fillStyle = "#1b1e21";
  ctx.fillRect(0, 0, cw, ch);
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? "rgba(255,255,255,0.018)" : "rgba(0,0,0,0.05)";
    ctx.fillRect(Math.random() * cw, Math.random() * ch, 1, 2 + Math.random() * 6);
  }
  const shade = ctx.createLinearGradient(0, 0, 0, ch);
  shade.addColorStop(0, "rgba(0,0,0,0.25)");
  shade.addColorStop(0.15, "rgba(0,0,0,0)");
  shade.addColorStop(0.85, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.3)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, cw, ch);

  // sub-panel seams with a lit edge, and their corner screws
  const sections: [number, number][] = [
    [-PANEL.w / 2, -0.18],
    [-0.18, 0.3],
    [0.3, PANEL.w / 2],
  ];
  for (const [x0, x1] of sections) {
    const [px0, py0] = toPx(x0 + 0.012, PANEL.h / 2 - 0.012, cw, ch);
    const [px1, py1] = toPx(x1 - 0.012, -PANEL.h / 2 + 0.012, cw, ch);
    ctx.strokeStyle = "#08090a";
    ctx.lineWidth = 5;
    ctx.strokeRect(px0, py0, px1 - px0, py1 - py0);
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px0 + 4, py0 + 4, px1 - px0 - 8, py1 - py0 - 8);
    for (const [sx, sy] of [
      [px0 + 22, py0 + 22],
      [px1 - 22, py0 + 22],
      [px0 + 22, py1 - 22],
      [px1 - 22, py1 - 22],
    ]) {
      ctx.fillStyle = "#4a5057";
      ctx.beginPath();
      ctx.arc(sx, sy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#1a1c1f";
      ctx.lineWidth = 2.5;
      const a = Math.random() * Math.PI;
      ctx.beginPath();
      ctx.moveTo(sx - 7 * Math.cos(a), sy - 7 * Math.sin(a));
      ctx.lineTo(sx + 7 * Math.cos(a), sy + 7 * Math.sin(a));
      ctx.stroke();
    }
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // switch labels and group brackets
  SWITCHES.labels.forEach((l, i) => {
    const [x, y] = toPx(SWITCHES.x0 + i * SWITCHES.step, SWITCHES.y - 0.048, cw, ch);
    ctx.fillStyle = PAPER;
    ctx.font = mono(15);
    ctx.fillText(l, x, y);
    const [ux, uy] = toPx(SWITCHES.x0 + i * SWITCHES.step, SWITCHES.y + 0.042, cw, ch);
    ctx.fillStyle = MUTE;
    ctx.font = mono(11);
    ctx.fillText("ON", ux, uy);
  });
  const bracket = (from: number, to: number, label: string) => {
    const [x0, y] = toPx(SWITCHES.x0 + from * SWITCHES.step - 0.06, SWITCHES.y + 0.07, cw, ch);
    const [x1] = toPx(SWITCHES.x0 + to * SWITCHES.step + 0.06, 0, cw, ch);
    ctx.strokeStyle = "rgba(230,227,220,0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y + 8);
    ctx.lineTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.lineTo(x1, y + 8);
    ctx.stroke();
    const w = ctx.measureText(label).width + 24;
    ctx.fillStyle = "#1b1e21";
    ctx.fillRect((x0 + x1) / 2 - w / 2, y - 10, w, 20);
    ctx.fillStyle = PAPER;
    ctx.font = mono(14);
    ctx.fillText(label, (x0 + x1) / 2, y);
  };
  ctx.font = mono(14);
  bracket(0, 2, "MONITOR");
  bracket(3, 7, "GUARD POLICY");
  bracket(8, 9, "PAYOUT");

  // link lamp labels
  LINK_LAMPS.labels.forEach((l, i) => {
    const [x, y] = toPx(LINK_LAMPS.x + 0.052, LINK_LAMPS.y0 - i * LINK_LAMPS.step, cw, ch);
    ctx.fillStyle = PAPER;
    ctx.font = mono(14);
    ctx.fillText(l, x, y);
  });
  {
    const [x, y] = toPx(LINK_LAMPS.x + 0.03, LINK_LAMPS.y0 + 0.06, cw, ch);
    ctx.fillStyle = MUTE;
    ctx.font = mono(12);
    ctx.fillText("DATA LINK", x, y);
  }

  // instrument captions above the gauges
  const cap = (x: number, y: number, t: string) => {
    const [px, py] = toPx(x, y, cw, ch);
    ctx.fillStyle = MUTE;
    ctx.font = mono(13);
    ctx.fillText(t, px, py);
  };
  cap(GAUGES.g1.x, GAUGES.g1.y + GAUGES.g1.r * 1.42, "PRIMARY");
  cap(MFD.x, LAMPS.y + 0.045, "CAUTION / WARNING");
  cap(GAUGES.clock.x, GAUGES.clock.y + GAUGES.clock.r * 1.45, "CLOCK");

  // maker's plate
  {
    const [x, y] = toPx(0.83, -0.235, cw, ch);
    ctx.fillStyle = "#24282d";
    ctx.fillRect(x - 120, y - 20, 240, 40);
    ctx.strokeStyle = "#3a3f45";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 120, y - 20, 240, 40);
    ctx.fillStyle = AMBER;
    ctx.font = mono(15);
    ctx.fillText("PERPCHUTE  PC-1", x, y);
  }
  const t = canvasTexture(c, 8);
  return t;
}

// ---------------------------------------------------------------- helpers

/** A box stretched between two points (pillars, struts). */
function Beam({ from, to, size = 0.06, material = frameMetal }: { from: [number, number, number]; to: [number, number, number]; size?: number; material?: THREE.Material }) {
  const { pos, quat, len } = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const d = b.clone().sub(a);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    return { pos: a.add(b).multiplyScalar(0.5), quat: q, len: d.length() };
  }, [from, to]);
  return (
    <mesh position={pos} quaternion={quat} material={material}>
      <boxGeometry args={[size, len, size * 0.8]} />
    </mesh>
  );
}

// ---------------------------------------------------------------- ripcord handle on the centre console

const CABLE_FROM = new THREE.Vector3(0, 0.018, 0.0);
const UP = new THREE.Vector3(0, 1, 0);
const TMP = new THREE.Vector3();
const cableMat = new THREE.MeshStandardMaterial({ color: "#b9b4aa", roughness: 0.35, metalness: 0.85 });

function Ripcord() {
  const stripes = useMemo(() => {
    const t = stripeTexture();
    t.repeat.set(4, 1);
    return t;
  }, []);
  const placard = useMemo(() => placardTexture(["RIPCORD", "PULL TO DEPLOY"], { w: 512, h: 160, color: "#111214", bg: "#e2a42e" }), []);
  const cover = useRef<THREE.Group>(null);
  const coverMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#8f2722", transparent: true, opacity: 0.5, roughness: 0.2, metalness: 0.2, depthWrite: false }),
    [],
  );
  const handle = useRef<THREE.Group>(null);
  const cable = useRef<THREE.Mesh>(null);
  const [hover, setHover] = useState(false);
  const glow = useMemo(() => glowTexture(), []);
  const glowMat = useMemo(
    () => new THREE.SpriteMaterial({ map: glow, color: AMBER, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
    [glow],
  );
  useFrame(() => {
    const s = frame.s;
    if (!s) return;
    // The cover swings up to stand behind the handle and turns more transparent, so the switches stay readable.
    // The cover flips up and away and fades out, so it never sits in front of the switches.
    if (cover.current) {
      cover.current.rotation.x = -s.cover * 1.9;
      cover.current.visible = s.cover < 0.98;
    }
    coverMat.opacity = 0.5 * (1 - s.cover);
    // The D-ring lies flat in its well; pulled, it comes up and toward the pilot on a steel cable.
    if (handle.current) {
      const h = s.handle;
      handle.current.position.set(0, 0.03 + h * 0.12, 0.03 + h * 0.15);
      handle.current.rotation.x = -Math.PI / 2 + 0.22 + h * 0.95;
      if (cable.current) {
        const a = CABLE_FROM;
        const b = handle.current.position;
        const len = a.distanceTo(b);
        cable.current.visible = h > 0.02;
        cable.current.position.copy(a).add(b).multiplyScalar(0.5);
        cable.current.scale.set(1, Math.max(len, 0.001), 1);
        cable.current.quaternion.setFromUnitVectors(UP, TMP.copy(b).sub(a).normalize());
      }
    }
    // The handle pulses while the rescue station waits for a pull.
    const waiting = s.mode === "rescue" && s.rescueMs < 0;
    const k = cockpit.glow > 1 ? 0.35 : 1; // the bloom pass already spreads the light
    glowMat.opacity = (waiting ? 0.35 + 0.25 * Math.sin(frame.t * 4) : hover ? 0.3 : 0.08) * k;
  });
  const canPull = () => frame.s?.mode === "rescue" && cockpit.rescueAt < 0;
  return (
    <group position={[0, 0.555, 0.36]} rotation={[-0.18, 0, 0]}>
      {/* housing well */}
      <mesh position={[0, 0.008, 0]} material={shellDark}>
        <boxGeometry args={[0.26, 0.018, 0.2]} />
      </mesh>
      <mesh position={[0, 0.0175, -0.115]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.2, 0.0625]} />
        <meshStandardMaterial map={placard} roughness={0.6} />
      </mesh>
      {/* D-ring handle */}
      <group
        ref={handle}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          if (canPull()) document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = "";
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (canPull()) pullRipcord();
        }}
      >
        <mesh rotation={[0, 0, Math.PI]} position={[0, 0.0, 0]}>
          <torusGeometry args={[0.055, 0.011, 14, 40, Math.PI]} />
          <meshStandardMaterial map={stripes} color="#b8b8b8" roughness={0.6} metalness={0.1} />
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 2]} position={[0, -0.055, 0]}>
          <cylinderGeometry args={[0.014, 0.014, 0.125, 20]} />
          <meshStandardMaterial map={stripes} color="#b8b8b8" roughness={0.6} />
        </mesh>
        <sprite material={glowMat} scale={[0.32, 0.22, 1]} position={[0, -0.03, 0.02]} />
      </group>
      <mesh ref={cable} visible={false} material={cableMat}>
        <cylinderGeometry args={[0.0035, 0.0035, 1, 8]} />
      </mesh>
      {/* hinged guard cover */}
      <group ref={cover} position={[0, 0.018, -0.1]}>
        <mesh position={[0, 0.04, 0.1]} material={coverMat}>
          <boxGeometry args={[0.24, 0.08, 0.2]} />
        </mesh>
        <mesh position={[0, 0.0, 0]} rotation={[0, 0, Math.PI / 2]} material={screwMat}>
          <cylinderGeometry args={[0.008, 0.008, 0.25, 12]} />
        </mesh>
      </group>
    </group>
  );
}

// ---------------------------------------------------------------- the cockpit

export function Cockpit({ data, light }: { data: CockpitData; light: boolean }) {
  const panelMap = useMemo(() => panelTexture(), []);
  const panelMat = useMemo(() => new THREE.MeshStandardMaterial({ map: panelMap, roughness: 0.72, metalness: 0.25 }), [panelMap]);
  const glow = useMemo(() => glowTexture(), []);
  const stripMat = useMemo(() => new THREE.MeshBasicMaterial({ color: AMBER, toneMapped: false }), []);
  const stripGlow = useMemo(
    () => new THREE.SpriteMaterial({ map: glow, color: "#ffb24a", transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending }),
    [glow],
  );
  const flood = useRef<THREE.SpotLight>(null);
  const floodTarget = useMemo(() => {
    const o = new THREE.Object3D();
    o.position.set(0, 0.78, 0.05);
    return o;
  }, []);

  useFrame(() => {
    const s = frame.s;
    if (!s) return;
    const pw = powerAt(s.boot, 0);
    stripMat.color.set(AMBER).multiplyScalar(pw * lit(0.35));
    stripGlow.opacity = (cockpit.glow > 1 ? 0.1 : 0.22) * pw;
    if (flood.current) flood.current.intensity = 3.6 * pw;
  });

  const screwPositions = useMemo(() => {
    const out: [number, number][] = [];
    for (const g of [GAUGES.g1, GAUGES.g2, GAUGES.g3]) {
      const d = g.r * 1.14;
      out.push([g.x - d, g.y + d], [g.x + d, g.y + d], [g.x - d, g.y - d], [g.x + d, g.y - d]);
    }
    const mx = MFD.w / 2 + 0.012;
    const my = MFD.h / 2 + 0.012;
    out.push([MFD.x - mx, MFD.y + my], [MFD.x + mx, MFD.y + my], [MFD.x - mx, MFD.y - my], [MFD.x + mx, MFD.y - my]);
    return out;
  }, []);
  const screws = useRef<THREE.InstancedMesh>(null);
  const placedScrews = useRef(false);
  useFrame(() => {
    if (placedScrews.current || !screws.current) return;
    const o = new THREE.Object3D();
    screwPositions.forEach(([x, y], i) => {
      o.position.set(x, y, 0.036);
      o.rotation.set(Math.PI / 2, 0, 0);
      o.updateMatrix();
      screws.current!.setMatrixAt(i, o.matrix);
    });
    screws.current.instanceMatrix.needsUpdate = true;
    placedScrews.current = true;
  });

  return (
    <group>
      {/* ---------- instrument panel ---------- */}
      <group position={PANEL.pos} rotation={[PANEL.tilt, 0, 0]}>
        <mesh material={shell} position={[0, 0, -PANEL.depth / 2]}>
          <boxGeometry args={[PANEL.w + 0.04, PANEL.h + 0.04, PANEL.depth]} />
        </mesh>
        <mesh material={panelMat} position={[0, 0, 0.0305]}>
          <planeGeometry args={[PANEL.w, PANEL.h]} />
        </mesh>
        <RoundGauge which="g2" index={1} />
        <RoundGauge which="g1" index={2} />
        <Mfd index={3} />
        <Lamps index={4} />
        <RoundGauge which="g3" index={5} />
        <Clock index={6} />
        <PresetKnob />
        <GaugeHoods />
        <Switches />
        <LinkLamps live={[data.accountsSource === "live", data.accountsSource === "live", data.replay.real]} />
        <instancedMesh ref={screws} args={[undefined, undefined, screwPositions.length]} material={screwMat}>
          <cylinderGeometry args={[0.0065, 0.0065, 0.004, 12]} />
        </instancedMesh>
      </group>

      <Compass />
      <Ribs />
      <Windshield />
      <Sidestick />
      <Dust count={light ? 120 : 360} />

      {/* ---------- glare shield with the amber flood strip ---------- */}
      <RoundedBox args={[2.62, 0.075, 0.42]} radius={0.03} smoothness={3} position={[0, 1.19, -0.03]} material={fabric} />
      <mesh position={[0, 1.148, 0.176]} material={stripMat}>
        <boxGeometry args={[2.1, 0.006, 0.008]} />
      </mesh>
      {[-0.8, -0.4, 0, 0.4, 0.8].map((x) => (
        <sprite key={x} material={stripGlow} position={[x, 1.14, 0.18]} scale={[0.7, 0.08, 1]} />
      ))}
      <spotLight
        ref={flood}
        position={[0, 1.14, 0.2]}
        target={floodTarget}
        color="#ffe6c7"
        angle={0.95}
        penumbra={1}
        distance={2.2}
        decay={1.6}
        intensity={0}
      />
      <primitive object={floodTarget} />

      {/* ---------- lower panel and centre console ---------- */}
      <mesh position={[0, 0.42, -0.02]} material={shellDark}>
        <boxGeometry args={[2.4, 0.5, 0.12]} />
      </mesh>
      <group position={[0, 0.44, 0.32]} rotation={[-0.18, 0, 0]}>
        <mesh material={shell}>
          <boxGeometry args={[0.58, 0.2, 0.62]} />
        </mesh>
        <mesh position={[0, 0.1006, 0]} rotation={[-Math.PI / 2, 0, 0]} material={carbonTop}>
          <planeGeometry args={[0.56, 0.6]} />
        </mesh>
      </group>
      <Ripcord />

      {/* side consoles with thrust-style levers */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 1.0, 0.56, 0.55]}>
          <mesh material={shell}>
            <boxGeometry args={[0.52, 0.12, 0.8]} />
          </mesh>
          <mesh position={[0, 0.0605, 0]} rotation={[-Math.PI / 2, 0, 0]} material={carbonTop}>
            <planeGeometry args={[0.5, 0.78]} />
          </mesh>
          {[-0.08, 0.08].map((x, i) => (
            <group key={x} position={[x, 0.06, 0.05 - i * 0.04]} rotation={[0.35 - i * 0.2, 0, 0]}>
              <mesh position={[0, 0.07, 0]} material={frameMetal}>
                <boxGeometry args={[0.018, 0.14, 0.018]} />
              </mesh>
              <mesh position={[0, 0.15, 0]}>
                <boxGeometry args={[0.06, 0.03, 0.035]} />
                <meshStandardMaterial color={i === 0 ? "#2a2e33" : AMBER} roughness={0.5} />
              </mesh>
            </group>
          ))}
          {Array.from({ length: 4 }, (_, i) => (
            <mesh key={i} position={[side * -0.16, 0.07, -0.25 + i * 0.12]} rotation={[0, 0, 0]} material={frameMetal}>
              <cylinderGeometry args={[0.022, 0.026, 0.03, 24]} />
            </mesh>
          ))}
        </group>
      ))}

      {/* ---------- airframe: side walls, pillars, roof ---------- */}
      {[-1, 1].map((side) => (
        <group key={`w${side}`}>
          <mesh position={[side * 1.42, 0.95, 0.5]} material={shellDark}>
            <boxGeometry args={[0.1, 1.5, 1.8]} />
          </mesh>
          <Beam from={[side * 1.3, 1.2, -0.2]} to={[side * 1.02, 1.95, 0.35]} size={0.08} />
          <Beam from={[side * 1.36, 1.22, 0.35]} to={[side * 1.3, 1.95, 0.75]} size={0.07} />
        </group>
      ))}
      <Hud />
      <mesh position={[0, 2.0, 0.75]} material={shellDark}>
        <boxGeometry args={[2.9, 0.1, 1.0]} />
      </mesh>
      <Beam from={[-1.05, 1.96, 0.33]} to={[1.05, 1.96, 0.33]} size={0.07} />
      {/* overhead panel strip with a few lit switches */}
      <mesh position={[0, 1.94, 0.62]} rotation={[0.3, 0, 0]} material={shell}>
        <boxGeometry args={[0.9, 0.04, 0.4]} />
      </mesh>
      {[-0.3, -0.15, 0, 0.15, 0.3].map((x) => (
        <mesh key={x} position={[x, 1.91, 0.6]}>
          <boxGeometry args={[0.035, 0.012, 0.02]} />
          <meshBasicMaterial color={x === 0 ? AMBER : "#3a2a12"} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}
