import { Barlow, Barlow_Semi_Condensed } from "next/font/google";

// Fonts of the Drafting table theme (VSK-5). Not preloaded: the browser fetches
// them only when that theme uses them.
const barlow = Barlow({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "600", "700"],
  style: ["normal", "italic"],
  variable: "--font-barlow",
  preload: false,
});
const barlowSemi = Barlow_Semi_Condensed({
  subsets: ["latin", "latin-ext"],
  weight: ["600"],
  variable: "--font-barlow-semi",
  preload: false,
});

// Class for <html>; it only defines the two variables.
export const themeFonts = `${barlow.variable} ${barlowSemi.variable}`;
