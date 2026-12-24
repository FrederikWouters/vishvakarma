import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The root layout is rendered on the public sign-in and not-found pages too, so
// it must not load any project before the sign-in is checked (VSK-53).
let cookie: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "vsk_session" && cookie ? { name, value: cookie } : undefined),
  }),
}));
// next/font only works inside a Next.js build.
vi.mock("next/font/local", () => ({ default: () => ({ variable: "" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/login" }));

import RootLayout from "@/app/layout";
import { prisma } from "@/lib/db";
import { signSession } from "@/lib/auth";

const PASSWORD = "test password";
const KEY = "HIDDENKEY";
const clean = () => prisma.project.deleteMany({ where: { key: KEY } });

describe("root layout — project data only after sign-in (VSK-53)", () => {
  const prev = process.env.VSK_ACCESS_PASSWORD;
  let id: string;

  beforeEach(async () => {
    process.env.VSK_ACCESS_PASSWORD = PASSWORD;
    await clean();
    id = (await prisma.project.create({ data: { name: "Hidden name", key: KEY } })).id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (prev === undefined) delete process.env.VSK_ACCESS_PASSWORD;
    else process.env.VSK_ACCESS_PASSWORD = prev;
  });
  afterAll(clean);

  async function render(value: string | undefined) {
    cookie = value;
    const query = vi.spyOn(prisma.project, "findMany");
    const tree = await RootLayout({ children: createElement("p", null, "page content") });
    // The element tree is what Next.js also sends along as data, so it counts too.
    const sent = renderToStaticMarkup(tree) + JSON.stringify(tree);
    expect(sent).toContain("page content");
    return { sent, queries: query.mock.calls.length };
  }

  it("sends and queries nothing without a valid sign-in", async () => {
    const valid = await signSession(PASSWORD);
    const cases = {
      "no cookie": undefined,
      expired: await signSession(PASSWORD, 1, Date.now() - 1000),
      "signed with an old password": await signSession("old password"),
      tampered: "A" + valid,
      broken: "%%%.###",
    };
    for (const [name, value] of Object.entries(cases)) {
      const { sent, queries } = await render(value);
      for (const secret of ["Hidden name", KEY, id]) expect(sent, name).not.toContain(secret);
      expect(sent, name).not.toContain("sidebar");
      expect(queries, name).toBe(0);
      vi.restoreAllMocks();
    }
  });

  it("shows the sidebar with the projects after sign-in", async () => {
    const { sent } = await render(await signSession(PASSWORD));
    expect(sent).toContain("Hidden name");
    expect(sent).toContain('class="sidebar"');
  });

  it("shows the sidebar when no password is configured (local development)", async () => {
    delete process.env.VSK_ACCESS_PASSWORD;
    expect((await render(undefined)).sent).toContain("Hidden name");
  });
});
