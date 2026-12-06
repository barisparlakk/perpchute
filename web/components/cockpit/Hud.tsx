"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { frame, lit, powerAt } from "./Instruments";
import { canvasTexture, drawHud, makeCanvas } from "./textures";

const W = 768;
const H = 512;
const GW = 0.42;
const GH = GW * (H / W);

const frameMat = new THREE.MeshStandardMaterial({ color: "#16191c", roughness: 0.55, metalness: 0.5 });

/**
 * Head-up display on the glare shield: a combiner glass that shows the score, the trigger and the
 * parachute symbol. On a rescue the chute opens here, in light, instead of a model outside the nose.
 */
export function Hud() {
  const { ctx, tex } = useMemo(() => {
    const { c, ctx } = makeCanvas(W, H);
    return { ctx, tex: canvasTexture(c, 8) };
  }, []);
  const symMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    [tex],
  );
  const glassMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: "#9cc4b4", transparent: true, opacity: 0.03, depthWrite: false }),
    [],
  );
  const drawn = useRef("");
  useFrame(() => {
    const s = frame.s;
    if (!s) return;
    if (drawn.current !== s.hudKey) {
      drawHud(ctx, W, H, s.hud);
      tex.needsUpdate = true;
      drawn.current = s.hudKey;
    }
    symMat.color.setScalar(powerAt(s.boot, 7) * lit(0.9) * 0.95);
  });
  return (
    <group position={[0, 1.235, 0.02]}>
      {/* base on the glare shield */}
      <mesh position={[0, 0.018, 0.02]} material={frameMat}>
        <boxGeometry args={[0.34, 0.036, 0.13]} />
      </mesh>
      {/* side posts */}
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * (GW / 2 + 0.006), 0.045 + GH * 0.3, -0.005]} rotation={[-0.14, 0, 0]} material={frameMat}>
          <boxGeometry args={[0.008, GH * 0.62, 0.01]} />
        </mesh>
      ))}
      <group position={[0, 0.045 + GH / 2, -0.005]} rotation={[-0.14, 0, 0]}>
        <mesh material={glassMat}>
          <planeGeometry args={[GW, GH]} />
        </mesh>
        <mesh material={symMat} position={[0, 0, 0.002]}>
          <planeGeometry args={[GW, GH]} />
        </mesh>
      </group>
    </group>
  );
}
