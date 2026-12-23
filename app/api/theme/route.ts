import { NextResponse } from "next/server";
import { isTheme, THEME_COOKIE, THEME_MAX_AGE } from "@/lib/theme";

// Stores the theme choice (VSK-5). The server sets the cookie because Safari
// keeps a cookie set by a script for only 7 days. It is not a secret, and
// ThemeSync reads it in the browser, so it is not httpOnly.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!isTheme(body?.theme)) {
    return NextResponse.json({ error: "Unknown theme" }, { status: 400 });
  }
  const res = NextResponse.json({ theme: body.theme });
  res.cookies.set(THEME_COOKIE, body.theme, {
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: THEME_MAX_AGE,
  });
  return res;
}
