"use client";

import { useEffect } from "react";

/**
 * Landing scroll motion, progressive: the page renders fully without JS, and this only adds the hidden start state
 * once it runs (html.reveal-on). Elements with [data-reveal] rise in when they enter the viewport; --d staggers them.
 * The hero scene ([data-parallax]) drifts slower than the page and the canopy ([data-fall]) keeps falling as you
 * scroll. Nothing moves when the user prefers reduced motion.
 */
export function ScrollMotion() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    root.classList.add("reveal-on");

    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          // In view enough, or already scrolled past (a jump or a reload halfway down): show it.
          if (e.isIntersecting && (e.intersectionRatio >= 0.12 || e.boundingClientRect.top < 0)) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: [0, 0.12] },
    );
    items.forEach((el) => io.observe(el));

    const layers = Array.from(document.querySelectorAll<HTMLElement>("[data-parallax], [data-fall]"));
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const y = Math.min(window.scrollY, 1200);
        for (const el of layers) {
          const k = Number(el.dataset.parallax ?? el.dataset.fall ?? 0);
          el.style.transform = `translate3d(0, ${(y * k).toFixed(1)}px, 0)`;
        }
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
      root.classList.remove("reveal-on");
    };
  }, []);
  return null;
}
