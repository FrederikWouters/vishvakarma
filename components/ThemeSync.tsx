"use client";

import { useEffect } from "react";
import { themeFromCookies } from "@/lib/theme";

// "Back" can show a page exactly as it was left, with the theme of that moment.
// Bring such a page in line with the current choice (VSK-5).
export default function ThemeSync() {
  useEffect(() => {
    function onShow(e: PageTransitionEvent) {
      if (e.persisted) document.documentElement.dataset.theme = themeFromCookies(document.cookie);
    }
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  return null;
}
