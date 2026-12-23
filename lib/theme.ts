// The app's colour themes (VSK-5). The choice lives in a cookie, so the server
// can put it on <html> before anything is drawn: no flash of the other theme,
// and it also works on the sign-in page. No database is involved.
export const THEMES = [
  { id: "dark", label: "Dark" },
  { id: "drafting-table", label: "Drafting table (light)" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "dark";
export const THEME_COOKIE = "vsk_theme";
// Browsers cap a cookie's life at 400 days.
export const THEME_MAX_AGE = 400 * 24 * 60 * 60;

export function isTheme(value: unknown): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}

// The theme to show for a cookie value; anything unknown gives the default.
export function resolveTheme(value: unknown): ThemeId {
  return isTheme(value) ? value : DEFAULT_THEME;
}

// The theme in a `document.cookie` string.
export function themeFromCookies(cookies: string): ThemeId {
  const pair = cookies.split("; ").find((c) => c.startsWith(`${THEME_COOKIE}=`));
  return resolveTheme(pair?.slice(THEME_COOKIE.length + 1));
}
