"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { cockpit, pullRipcord, RESCUE_TIMELINE as T } from "./store";
import type { CockpitData } from "./types";

// The 3D scene is a separate chunk, fetched after the page has painted.
const Scene = dynamic(() => import("./Scene"), { ssr: false });

/** If the scene chunk or the GL context fails, keep the poster instead of taking the page down. */
class SceneBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function webglOk() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * Scroll-driven cockpit: a sticky full-screen WebGL stage behind the four tour sections (children with
 * `data-station`). Scrolling sets `cockpit.progress`; the scene flies the camera between stations.
 * Until the scene is ready (or without WebGL) the server-rendered `poster` shows instead.
 */
export function CockpitTour({ data, poster, children }: { data: CockpitData; poster: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState(false);
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState(true);
  const [phone, setPhone] = useState(false);
  const [lowPower, setLowPower] = useState(false);

  // Decide once on the client: WebGL present → load the scene when the browser is idle.
  useEffect(() => {
    cockpit.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const narrow = window.matchMedia("(max-width: 767px)");
    const onNarrow = () => setPhone(narrow.matches);
    onNarrow();
    narrow.addEventListener("change", onNarrow);
    setLowPower(narrow.matches || window.matchMedia("(pointer: coarse)").matches);
    if (webglOk()) {
      const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
      const go = () => setLoad(true);
      if (w.requestIdleCallback) w.requestIdleCallback(go, { timeout: 1200 });
      else setTimeout(go, 300);
    }
    return () => narrow.removeEventListener("change", onNarrow);
  }, []);

  // Scroll → continuous station index. The camera lingers at each station and travels in between.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const sections = Array.from(el.querySelectorAll<HTMLElement>("[data-station]"));
    let raf = 0;
    const update = () => {
      raf = 0;
      const mid = window.innerHeight * 0.5;
      const centers = sections.map((s) => {
        const r = s.getBoundingClientRect();
        return r.top + Math.min(r.height, window.innerHeight) * 0.5;
      });
      let p = 0;
      if (mid >= centers[centers.length - 1]) p = centers.length - 1;
      else
        for (let i = 0; i < centers.length - 1; i++) {
          if (mid >= centers[i] && mid < centers[i + 1]) {
            const f = (mid - centers[i]) / (centers[i + 1] - centers[i]);
            // hold the first and last 20% of each leg at the station
            const g = Math.min(1, Math.max(0, (f - 0.2) / 0.6));
            p = i + g;
            break;
          }
        }
      cockpit.progress = p;
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  // Stop rendering when the tour is off screen.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      cockpit.visible = e.isIntersecting;
      setActive(e.isIntersecting);
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Pointer → slight head movement.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      cockpit.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      cockpit.pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return (
    <div ref={root} className="relative">
      {/* stage */}
      <div className="sticky top-0 -mb-[100svh] h-[100svh] overflow-hidden">
        {/* The poster stays readable until the scene has drawn; after the cross-fade it leaves the a11y tree. */}
        <div
          className={`absolute inset-0 transition-opacity duration-700 ${ready ? "opacity-0" : "opacity-100"}`}
          inert={ready || undefined}
          aria-hidden={ready || undefined}
        >
          {poster}
        </div>
        {load && (
          <div className={`absolute inset-0 transition-opacity duration-700 ${ready ? "opacity-100" : "opacity-0"}`} aria-hidden>
            <SceneBoundary
              onError={() => {
                setReady(false);
                setLoad(false);
              }}
            >
              <Scene data={data} phone={phone} lowPower={lowPower} active={active} onReady={() => setReady(true)} />
            </SceneBoundary>
          </div>
        )}
        {/* legibility: the copy sits on the left (desktop) or the bottom (phone) */}
        <div className="from-ink via-ink/70 pointer-events-none absolute inset-0 hidden bg-gradient-to-r to-transparent to-55% md:block" />
        <div className="from-ink via-ink/85 pointer-events-none absolute inset-0 bg-gradient-to-t via-45% to-transparent to-68% md:hidden" />
      </div>
      <div className="pointer-events-none relative [&_a]:pointer-events-auto [&_button]:pointer-events-auto">{children}</div>
    </div>
  );
}

/** HTML control for the scene's ripcord. Also re-runs the rescue. */
export function PullButton() {
  const [state, setState] = useState<"ready" | "running" | "done">("ready");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const l = () => {
      clearTimeout(timer);
      if (cockpit.rescueAt < 0) setState("ready");
      else {
        setState("running");
        timer = setTimeout(() => setState("done"), T.done);
      }
    };
    cockpit.listeners.add(l);
    return () => {
      cockpit.listeners.delete(l);
      clearTimeout(timer);
    };
  }, []);
  return (
    <>
    <button
      type="button"
      className="btn btn-signal pointer-events-auto"
      disabled={state === "running"}
      onClick={() => {
        // Make sure the camera is at the rescue station, then pull.
        const sec = document.querySelector<HTMLElement>('[data-station="2"]');
        if (sec && Math.abs(cockpit.progress - 2) > 0.2) sec.scrollIntoView({ behavior: cockpit.reducedMotion ? "auto" : "smooth", block: "center" });
        pullRipcord();
      }}
    >
      {state === "ready" ? "Pull the ripcord" : state === "running" ? "Rescue running…" : "Pull it again"}
    </button>
    <span className="sr-only" aria-live="polite">
      {state === "running" ? "Replaying the recorded fork rescue." : state === "done" ? "Rescue replay finished." : ""}
    </span>
    </>
  );
}
