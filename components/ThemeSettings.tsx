"use client";

import { useRef, useState } from "react";
import { THEMES, type ThemeId } from "@/lib/theme";
import { useDialogs } from "./Dialogs";

async function save(theme: ThemeId): Promise<boolean> {
  try {
    const res = await fetch("/api/theme", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme }),
      keepalive: true, // also save when the page is left right away
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Settings that apply to the whole app, whichever project is selected (VSK-5).
export default function ThemeSettings({ initialTheme }: { initialTheme: ThemeId }) {
  const dialogs = useDialogs();
  const [theme, setTheme] = useState<ThemeId>(initialTheme);
  const saved = useRef<ThemeId>(initialTheme);
  const latest = useRef<ThemeId>(initialTheme);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  function show(next: ThemeId) {
    latest.current = next;
    setTheme(next);
    document.documentElement.dataset.theme = next;
  }

  function choose(next: ThemeId, input: HTMLElement) {
    show(next);
    // One save at a time: after quick changes the last choice is what is kept.
    queue.current = queue.current.then(async () => {
      if (await save(next)) {
        saved.current = next;
        return;
      }
      if (latest.current !== next) return; // a newer choice is on its way
      show(saved.current);
      await dialogs.alert({
        title: "Couldn't save theme",
        message: "The theme wasn't changed. Please try again.",
      });
      input
        .closest("fieldset")
        ?.querySelector<HTMLInputElement>(`[value="${saved.current}"]`)
        ?.focus();
    });
  }

  return (
    <section className="settings settings-section">
      <h2 className="settings-heading">General</h2>
      <fieldset className="theme-options">
        <legend className="modal-label">Theme</legend>
        {THEMES.map((t) => (
          <label key={t.id} className="theme-option">
            <input
              type="radio"
              name="theme"
              value={t.id}
              checked={theme === t.id}
              // Firefox can restore an old choice on reload that no longer
              // matches the theme on screen.
              autoComplete="off"
              onChange={(e) => choose(t.id, e.currentTarget)}
            />
            {t.label}
          </label>
        ))}
      </fieldset>
    </section>
  );
}
