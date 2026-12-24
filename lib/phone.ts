import { useEffect, useSyncExternalStore } from "react";

// When the phone layout applies (VSK-52): a narrow screen, or a phone held
// sideways. "coarse" means that touch is the main way of pointing, so a low
// window on a computer keeps the desktop layout.
// The phone rules in app/globals.css have the same condition; tests/phone.test.ts
// compares the two.
export const PHONE_QUERY = "(max-width: 720px), (max-height: 500px) and (pointer: coarse)";

// jsdom has no matchMedia.
const query = () =>
  typeof window === "undefined" ? undefined : window.matchMedia?.(PHONE_QUERY);

/** For use in event handlers. */
export const isPhone = () => query()?.matches ?? false;

function subscribe(onChange: () => void) {
  const list = query();
  list?.addEventListener("change", onChange);
  return () => list?.removeEventListener("change", onChange);
}

/** Only where the two layouts need different elements. If CSS can do it, let CSS
 *  do it: the server does not know the screen, so it always renders `false`. */
export const usePhone = () => useSyncExternalStore(subscribe, isPhone, () => false);

/** Tells the styles which part of the screen is free, as --visible-top and
 *  --visible-height. The keyboard of a phone covers the page without making it
 *  smaller (Safari, and Chrome since version 108), so a full-screen window would
 *  continue behind it. Only the phone rules use these. */
export function useVisibleArea() {
  useEffect(() => {
    const area = window.visualViewport;
    if (!area) return;
    const style = document.documentElement.style;
    function follow() {
      const { height, offsetTop, scale } = area!;
      // Zooming in also makes this area smaller, but the window must stay as it is.
      const zoomed = scale > 1.01;
      style.setProperty("--visible-height", `${Math.round(height * scale)}px`);
      style.setProperty("--visible-top", `${zoomed ? 0 : Math.round(offsetTop)}px`);
    }
    follow();
    area.addEventListener("resize", follow);
    area.addEventListener("scroll", follow);
    return () => {
      area.removeEventListener("resize", follow);
      area.removeEventListener("scroll", follow);
    };
  }, []);
}
