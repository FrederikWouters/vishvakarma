import localFont from "next/font/local";

// Fonts of the Drafting table theme (VSK-5). Not preloaded: the browser fetches
// them only when that theme uses them.
//
// The files are the unchanged "latin" files of Google Fonts, licensed under
// OFL.txt. They are in the repo so that a build does not depend on Google. Letters
// outside this set (such as "ł") use the system font.
const barlow = localFont({
  src: [
    { path: "./barlow-400.woff2", weight: "400", style: "normal" },
    { path: "./barlow-400-italic.woff2", weight: "400", style: "italic" },
    { path: "./barlow-600.woff2", weight: "600", style: "normal" },
    { path: "./barlow-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-barlow",
  preload: false,
});
const barlowSemi = localFont({
  src: "./barlow-semi-condensed-600.woff2",
  weight: "600",
  variable: "--font-barlow-semi",
  preload: false,
});

// Class for <html>; it only defines the two variables.
export const themeFonts = `${barlow.variable} ${barlowSemi.variable}`;
