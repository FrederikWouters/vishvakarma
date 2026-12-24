import { useSyncExternalStore } from "react";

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
