import type { CSSProperties } from "react";

// A label's stored colour as a CSS variable. The .chip rules in globals.css
// decide per theme how to use it, so the text stays readable on it (VSK-5).
export function labelStyle(color: string): CSSProperties {
  return { "--label": color } as CSSProperties;
}
