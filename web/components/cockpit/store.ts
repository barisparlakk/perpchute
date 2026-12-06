/**
 * Tiny mutable store shared by the HTML tour and the WebGL scene. The scene reads it every frame;
 * nothing here triggers React renders, so scrolling never re-renders the page.
 */
export const cockpit = {
  /** Continuous scroll position through the tour: 0 = hero, 1 = at risk, 2 = rescue, 3 = replay. */
  progress: 0,
  /** Pointer in -1..1, for a little head movement. */
  pointer: { x: 0, y: 0 },
  /** performance.now() when the ripcord was pulled; -1 = not pulled. */
  rescueAt: -1,
  /** Whether the tour is on screen (the scene stops rendering when it isn't). */
  visible: true,
  reducedMotion: false,
  /** Brightness multiplier for backlit instruments. >1 when the bloom pass is on, so their light spills. */
  glow: 1,
  /** Listeners for HTML readouts that mirror the scene (rescue step changes). */
  listeners: new Set<() => void>(),
};

export function pullRipcord() {
  cockpit.rescueAt = performance.now();
  cockpit.listeners.forEach((l) => l());
}

/** Rescue timeline in ms from the pull. Shared by the scene and the HTML log. */
export const RESCUE_TIMELINE = {
  coverOpen: 0,
  handlePulled: 450,
  canopyStart: 900,
  canopyOpen: 2600,
  firstAction: 1800, // needle starts falling (first recorded rescue)
  secondAction: 4200, // second recorded rescue
  done: 6500,
} as const;
