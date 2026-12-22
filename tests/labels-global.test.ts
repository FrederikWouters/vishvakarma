import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

// revalidatePath only works inside a Next request context; stub it for tests.
const revalidatePathMock = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePathMock(...args) }));

import { prisma } from "@/lib/db";
import { GLOBAL_LABELS_PROJECT_KEY } from "@/lib/boards";
import { sameLabelName } from "@/lib/labels";
import { GET as listLabels, POST as createLabel } from "@/app/api/labels/route";
import { GET as getLabel, PATCH as patchLabel, DELETE as deleteLabel } from "@/app/api/labels/[id]/route";
import { PATCH as patchTicket } from "@/app/api/tickets/[id]/route";

// The test files share one database. Every test starts without projects of this
// file, and nothing global is left behind for the VSK-28 isolation tests.
const KEYS = [GLOBAL_LABELS_PROJECT_KEY, "GLA", "GLB", "GLC"];
const clean = () => prisma.project.deleteMany({ where: { key: { in: KEYS } } });

function req(body?: unknown) {
  return new Request("http://test/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function project(key: string, name = key) {
  return prisma.project.create({
    data: { name, key, columns: { create: [{ name: "Open", board: "analysis", order: 0 }] } },
    include: { columns: true },
  });
}
type P = Awaited<ReturnType<typeof project>>;

const label = (p: P, name: string, extra: { color?: string; isGlobal?: boolean } = {}) =>
  prisma.label.create({ data: { name, projectId: p.id, ...extra } });

async function tickets(p: P, count: number, ...labelIds: string[]) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const number = (await prisma.ticket.count({ where: { projectId: p.id } })) + 1;
    const t = await prisma.ticket.create({
      data: {
        title: `t${number}`, number, order: number, projectId: p.id, columnId: p.columns[0].id,
        labels: { connect: labelIds.map((id) => ({ id })) },
      },
    });
    ids.push(t.id);
  }
  return ids;
}

const available = async (p: P) => {
  const res = await listLabels(new Request(`http://test/api/labels?projectId=${p.id}`));
  return (await res.json()) as { id: string; name: string; isGlobal: boolean }[];
};
const labelIdsOf = async (ticketId: string) =>
  (await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: { labels: true } })).labels
    .map((l) => l.id)
    .sort();
const snapshot = () =>
  prisma.label.findMany({ orderBy: { id: "asc" }, include: { tickets: { select: { id: true }, orderBy: { id: "asc" } } } });

/** Expects a refusal that changes no label and no ticket link. */
async function refused(run: () => Promise<Response>, status: number) {
  const before = await snapshot();
  const res = await run();
  expect(res.status).toBe(status);
  expect(await snapshot()).toEqual(before);
  return ((await res.json()) as { error: string }).error;
}

let vsk: P, a: P, b: P;
beforeEach(async () => {
  await clean();
  vsk = await project(GLOBAL_LABELS_PROJECT_KEY, "Vishvakarma");
  a = await project("GLA", "Alpha");
  b = await project("GLB", "Beta");
});
afterAll(clean);

describe("availability (VSK-48 FR1-FR4)", () => {
  it("creates local labels by default, visible in their own project only", async () => {
    const res = await createLabel(req({ projectId: a.id, name: "bug" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ isGlobal: false, projectId: a.id });
    expect((await available(a)).map((l) => l.name)).toEqual(["bug"]);
    expect(await available(b)).toEqual([]);
  });

  it("offers local plus global labels sorted by name, also in a project created later", async () => {
    const g = await label(vsk, "middle", { isGlobal: true });
    await label(vsk, "vsk-only");
    await label(a, "zulu");
    await label(a, "alpha");
    expect((await available(a)).map((l) => l.name)).toEqual(["alpha", "middle", "zulu"]);
    const later = await project("GLC");
    expect(await available(later)).toMatchObject([{ id: g.id, isGlobal: true }]);
  });

  it("compares names without case, and treats _ and % as plain characters", () => {
    expect(sameLabelName("Claude", "claude")).toBe(true);
    expect(sameLabelName("a_b", "axb")).toBe(false);
    expect(sameLabelName("Claude", "Claude Code")).toBe(false);
  });
});

describe("make global (FR7, FR9)", () => {
  it("moves the label to VSK and keeps it on its tickets", async () => {
    const l = await label(a, "bug", { color: "#ef4444" });
    const ids = await tickets(a, 3, l.id);
    revalidatePathMock.mockClear();
    const res = await patchLabel(req({ isGlobal: true }), ctx(l.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: l.id, name: "bug", color: "#ef4444", projectId: vsk.id, isGlobal: true,
    });
    for (const id of ids) expect(await labelIdsOf(id)).toEqual([l.id]);
    expect(revalidatePathMock).toHaveBeenCalledWith("/projects/[id]/board/[board]", "page");
    expect(revalidatePathMock).toHaveBeenCalledWith("/settings");
  });

  it("is refused when another project has the name in any case, naming projects and counts", async () => {
    const l = await label(vsk, "bug");
    await tickets(a, 5, (await label(a, "Bug")).id);
    await tickets(b, 1, (await label(b, "BUG")).id);
    const error = await refused(() => patchLabel(req({ isGlobal: true }), ctx(l.id)), 409);
    expect(error).toBe(
      'Can\'t make "bug" global: Alpha (GLA) has a label "Bug" on 5 tickets and Beta (GLB) has a label "BUG" on 1 ticket. Rename or delete them first.'
    );
  });

  it("is refused for a case variant in the same project", async () => {
    const l = await label(a, "bug");
    await label(a, "Bug");
    const error = await refused(() => patchLabel(req({ isGlobal: true }), ctx(l.id)), 409);
    expect(error).toContain('Alpha (GLA) has a label "Bug" on 0 tickets. Rename or delete it first.');
  });

  it("is refused when there is no VSK project", async () => {
    const l = await label(a, "bug");
    await prisma.project.delete({ where: { id: vsk.id } });
    const error = await refused(() => patchLabel(req({ isGlobal: true }), ctx(l.id)), 409);
    expect(error).toContain("VSK");
  });
});

describe("switch global off (FR13 as reviewed)", () => {
  it("stays in VSK when no ticket uses it", async () => {
    const l = await label(vsk, "bug", { isGlobal: true });
    const res = await patchLabel(req({ isGlobal: false }), ctx(l.id));
    expect(await res.json()).toMatchObject({ id: l.id, isGlobal: false, projectId: vsk.id });
  });

  it("moves to the one project that uses it, so an accidental switch can be undone", async () => {
    const l = await label(a, "bug");
    const [t] = await tickets(a, 1, l.id);
    await patchLabel(req({ isGlobal: true }), ctx(l.id));
    const res = await patchLabel(req({ isGlobal: false }), ctx(l.id));
    expect(await res.json()).toMatchObject({ id: l.id, isGlobal: false, projectId: a.id });
    expect(await labelIdsOf(t)).toEqual([l.id]);
    expect(await available(vsk)).toEqual([]);
  });

  it("is refused when two projects use it, naming projects and counts", async () => {
    const l = await label(vsk, "bug", { isGlobal: true });
    await tickets(b, 1, l.id);
    await tickets(a, 3, l.id);
    const error = await refused(() => patchLabel(req({ isGlobal: false }), ctx(l.id)), 409);
    expect(error).toBe(
      'Can\'t switch "bug" to local: it is used in Alpha (GLA) on 3 tickets and Beta (GLB) on 1 ticket.'
    );
  });
});

describe("the isGlobal request", () => {
  it("changes nothing when the label already has that value", async () => {
    const g = await label(vsk, "g", { isGlobal: true });
    const l = await label(a, "l");
    const before = await snapshot();
    expect((await patchLabel(req({ isGlobal: true }), ctx(g.id))).status).toBe(200);
    expect((await patchLabel(req({ isGlobal: false }), ctx(l.id))).status).toBe(200);
    expect(await snapshot()).toEqual(before);
  });

  it("returns 400 for a non-boolean or a combined change, 404 for an unknown label", async () => {
    const l = await label(a, "bug");
    for (const body of [
      { isGlobal: "true" },
      { isGlobal: null },
      { isGlobal: true, name: "x" },
      { isGlobal: true, color: "#000000" },
    ]) {
      await refused(() => patchLabel(req(body), ctx(l.id)), 400);
    }
    expect((await patchLabel(req({ isGlobal: true }), ctx("nope"))).status).toBe(404);
  });
});

describe("names (FR8, FR11, FR12)", () => {
  it("creating a label with a global name returns the global label unchanged", async () => {
    const g = await label(vsk, "Claude", { isGlobal: true, color: "#10b981" });
    for (const p of [a, vsk]) {
      const res = await createLabel(req({ projectId: p.id, name: "claude", color: "#ef4444" }));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ id: g.id, name: "Claude", color: "#10b981", isGlobal: true });
    }
    expect(await prisma.label.count({ where: { projectId: { in: [vsk.id, a.id] } } })).toBe(1);
  });

  it("refuses renaming a local label to a global name", async () => {
    await label(vsk, "Claude", { isGlobal: true });
    const l = await label(a, "helper");
    const error = await refused(() => patchLabel(req({ name: "claude" }), ctx(l.id)), 409);
    expect(error).toBe('A global label named "Claude" already exists in Vishvakarma (VSK)');
  });

  it("refuses renaming a global label to a name any project uses", async () => {
    const g = await label(vsk, "Claude", { isGlobal: true });
    await label(b, "Helper");
    const error = await refused(() => patchLabel(req({ name: "helper" }), ctx(g.id)), 409);
    expect(error).toBe('A label named "Helper" already exists in Beta (GLB)');
  });

  it("allows a case-only rename, a global recolour, and the same local name in two projects", async () => {
    const g = await label(vsk, "claude", { isGlobal: true });
    const renamed = await patchLabel(req({ name: "Claude", color: "#3b82f6" }), ctx(g.id));
    expect(await renamed.json()).toMatchObject({ name: "Claude", color: "#3b82f6", isGlobal: true });
    await label(a, "x");
    const l = await label(b, "y");
    expect((await patchLabel(req({ name: "x" }), ctx(l.id))).status).toBe(200);
  });

  it("still refuses an exact duplicate within one project", async () => {
    await label(a, "x");
    const l = await label(a, "y");
    await refused(() => patchLabel(req({ name: "x" }), ctx(l.id)), 409);
  });
});

describe("usage and delete (FR14)", () => {
  it("returns ticket counts per project, sorted by key, without unused projects", async () => {
    const g = await label(vsk, "bug", { isGlobal: true });
    await tickets(b, 2, g.id);
    await tickets(a, 1, g.id);
    await tickets(a, 1);
    const res = await getLabel(req(), ctx(g.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ...g,
      usage: [
        { projectId: a.id, projectKey: "GLA", projectName: "Alpha", ticketCount: 1 },
        { projectId: b.id, projectKey: "GLB", projectName: "Beta", ticketCount: 2 },
      ],
    });
    expect((await getLabel(req(), ctx("nope"))).status).toBe(404);
  });

  it("removes a deleted global label from tickets in every project", async () => {
    const g = await label(vsk, "bug", { isGlobal: true });
    const [ta] = await tickets(a, 1, g.id);
    const [tb] = await tickets(b, 1, g.id);
    expect((await deleteLabel(req(), ctx(g.id))).status).toBe(200);
    expect(await labelIdsOf(ta)).toEqual([]);
    expect(await labelIdsOf(tb)).toEqual([]);
  });
});

describe("PATCH /api/tickets/[id] — only available labels", () => {
  it("keeps local and global labels, and ignores another project's and deleted ones", async () => {
    const own = await label(a, "own");
    const g = await label(vsk, "glob", { isGlobal: true });
    const foreign = await label(b, "foreign");
    const deleted = await label(a, "deleted");
    await prisma.label.delete({ where: { id: deleted.id } });
    const [t] = await tickets(a, 1);
    const res = await patchTicket(
      req({ labelIds: [own.id, g.id, foreign.id, deleted.id] }), ctx(t)
    );
    expect(res.status).toBe(200);
    expect((await res.json()).labels.map((l: { name: string }) => l.name)).toEqual(["glob", "own"]);
    expect(await labelIdsOf(t)).toEqual([g.id, own.id].sort());
  });

  it("does not put a label back that was switched to VSK-local while the modal was open", async () => {
    const g = await label(vsk, "bug", { isGlobal: true });
    const [t] = await tickets(a, 1);
    await patchLabel(req({ isGlobal: false }), ctx(g.id));
    await patchTicket(req({ title: "saved", labelIds: [g.id] }), ctx(t));
    expect(await labelIdsOf(t)).toEqual([]);
  });

  it("still clears all labels with an empty list, and leaves them alone without labelIds", async () => {
    const own = await label(a, "own");
    const [t] = await tickets(a, 1, own.id);
    await patchTicket(req({ title: "renamed" }), ctx(t));
    expect(await labelIdsOf(t)).toEqual([own.id]);
    await patchTicket(req({ labelIds: [] }), ctx(t));
    expect(await labelIdsOf(t)).toEqual([]);
  });
});
