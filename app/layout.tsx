import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { themeFonts } from "./fonts";
import { COOKIE_NAME, hasAccess } from "@/lib/auth";
import { prisma } from "@/lib/db";
import Sidebar from "@/components/Sidebar";
import { DialogProvider } from "@/components/Dialogs";
import ThemeSync from "@/components/ThemeSync";
import { resolveTheme, THEME_COOKIE } from "@/lib/theme";

export const metadata: Metadata = {
  title: "Vishvakarma",
  description: "A Jira-like project board with swimlanes and tickets",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const store = await cookies();
  const theme = resolveTheme(store.get(THEME_COOKIE)?.value);
  // This layout also wraps the public sign-in page and the not-found page, so
  // load the projects only after checking the sign-in (VSK-53). Signing in and
  // out loads a full page, so the sidebar follows without a manual reload.
  const signedIn = await hasAccess(store.get(COOKIE_NAME)?.value);
  const projects = signedIn
    ? await prisma.project.findMany({
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, key: true },
      })
    : null;

  return (
    <html lang="en" data-theme={theme} className={themeFonts}>
      <body>
        <ThemeSync />
        <header className="topbar">
          {projects && (
            <button className="menu-open" popoverTarget="project-menu">
              <span aria-hidden>☰</span> Projects
            </button>
          )}
          <a href="/" className="brand">
            Vishvakarma
          </a>
          <a href="/settings" className="topbar-link">
            Settings
          </a>
        </header>
        <DialogProvider>
          <div className="shell">
            {projects && <Sidebar projects={projects} />}
            <main>{children}</main>
          </div>
        </DialogProvider>
      </body>
    </html>
  );
}
