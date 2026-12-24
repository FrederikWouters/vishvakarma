// VSK-5: the theme choice, and the colours of both themes in app/globals.css.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/theme/route";
import { DEFAULT_THEME, resolveTheme, THEME_MAX_AGE, THEMES, themeFromCookies } from "@/lib/theme";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  ""
);
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
};
const tokens = (selector: string) =>
  Object.fromEntries(
    [...block(selector).matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])
  );
const dark = tokens(":root");
const light = { ...dark, ...tokens(':root[data-theme="drafting-table"]') };

type Rgb = number[];
const rgb = (hex: string): Rgb => {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, "$&$&") : hex;
  expect(full).toMatch(/^#[0-9a-f]{6}$/i);
  return [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16));
};
const luminance = (c: Rgb) => {
  const [r, g, b] = c
    .map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const mix = (a: Rgb, share: number, b: Rgb) => a.map((v, i) => v * share + b[i] * (1 - share));

const TEXT = [
  ...["text", "muted", "accent"].flatMap((t) =>
    ["bg", "panel", "panel-2"].map((s) => [t, s] as const)
  ),
  ["on-topbar", "topbar"],
  ["topbar-muted", "topbar"],
  ["on-accent", "accent-strong"],
  ["on-accent", "danger"],
  ["danger-text", "panel"],
  ["error-text", "bg"],
] as const;

describe("theme choice", () => {
  it("falls back to dark for anything unknown", () => {
    expect(DEFAULT_THEME).toBe("dark");
    for (const value of [undefined, null, "", "rosewood", "DARK", 'dark" onload="x'])
      expect(resolveTheme(value)).toBe("dark");
    expect(resolveTheme("drafting-table")).toBe("drafting-table");
  });

  it("reads the theme from the browser's cookies", () => {
    expect(themeFromCookies("a=1; vsk_theme=drafting-table; b=2")).toBe("drafting-table");
    expect(themeFromCookies("old_vsk_theme=drafting-table")).toBe("dark");
    expect(themeFromCookies("vsk_theme=nonsense")).toBe("dark");
    expect(themeFromCookies("")).toBe("dark");
  });

  const post = (body: string) =>
    POST(new Request("http://localhost/api/theme", { method: "POST", body }));

  it("stores every theme in a long-lived cookie for the whole site", async () => {
    for (const { id } of THEMES) {
      const res = await post(JSON.stringify({ theme: id }));
      expect(res.status).toBe(200);
      const cookie = res.headers.get("set-cookie")!;
      expect(themeFromCookies(cookie)).toBe(id);
      expect(cookie).toContain("Path=/;");
      expect(cookie).toContain(`Max-Age=${THEME_MAX_AGE}`);
      expect(cookie).toMatch(/samesite=lax/i);
      // The page reads it too, when the browser restores it with "Back".
      expect(cookie).not.toMatch(/httponly/i);
    }
  });

  it("refuses an unknown theme without storing anything", async () => {
    for (const body of ['{"theme":"rosewood"}', "{}", "null", "not json"]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("colours", () => {
  it("keeps the dark theme as it was before VSK-5", () => {
    expect(dark).toMatchObject({
      bg: "#0f1115",
      panel: "#171a21",
      "panel-2": "#1e222b",
      border: "#2a2f3a",
      text: "#e6e8ec",
      muted: "#9aa3b2",
      accent: "#6ea8fe",
      "accent-strong": "#3b82f6",
      danger: "#ef4444",
      "danger-text": "#ff6b6b",
      "error-text": "#c0392b",
    });
  });

  it("has readable text on every surface in the light theme (AA, 4.5:1)", () => {
    for (const [text, surface] of TEXT)
      expect(contrast(rgb(light[text]), rgb(light[surface])), `${text} on ${surface}`)
        .toBeGreaterThanOrEqual(4.5);
  });

  it("has visible control edges and focus outlines in the light theme (AA, 3:1)", () => {
    for (const surface of ["bg", "panel", "panel-2"])
      for (const line of ["border-strong", "accent"])
        expect(contrast(rgb(light[line]), rgb(light[surface])), `${line} on ${surface}`)
          .toBeGreaterThanOrEqual(3);
  });

  it("adds no new unreadable pair to the dark theme", () => {
    const failing = TEXT.filter(([t, s]) => contrast(rgb(dark[t]), rgb(dark[s])) < 4.5);
    // These were there before VSK-5. Dark had to stay as it was.
    expect(failing.map((p) => p.join(" on "))).toEqual([
      "on-accent on accent-strong",
      "on-accent on danger",
      "error-text on bg",
    ]);
  });

  it("keeps label text readable in the light theme, whatever the label's colour", () => {
    // The shares must match the .chip rules in globals.css.
    expect(css).toContain("color: color-mix(in srgb, var(--label) 35%, var(--text));");
    expect(css).toContain("background-color: color-mix(in srgb, var(--label) 13%, #fff);");
    const [text, white] = [rgb(light.text), [255, 255, 255]];
    let lowest = Infinity;
    for (let r = 0; r <= 255; r += 15)
      for (let g = 0; g <= 255; g += 15)
        for (let b = 0; b <= 255; b += 15) {
          const ink = mix([r, g, b], 0.35, text);
          const chip = contrast(ink, mix([r, g, b], 0.13, white));
          lowest = Math.min(lowest, chip);
        }
    expect(lowest).toBeGreaterThanOrEqual(4.5);
  });
});

describe("globals.css", () => {
  const rules = css
    .replace(/:root(\[[^\]]+\])? \{[^}]*\}/g, "")
    // The light label tint is mixed with white.
    .replace(/color-mix\([^;]+;/g, ";");

  it("has fixed colours only in the token blocks, so a theme can change them all", () => {
    expect(rules.match(/#[0-9a-f]{3,8}\b|rgba?\(|:\s*(white|black)\b/gi)).toBeNull();
  });

  it("only uses tokens that exist", () => {
    const used = new Set([...css.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]));
    // Set by the label itself, by next/font and by lib/phone.ts.
    for (const name of ["label", "font-barlow", "font-barlow-semi", "visible-top", "visible-height"]) used.delete(name);
    expect([...used].filter((name) => !(name in dark))).toEqual([]);
  });
});
