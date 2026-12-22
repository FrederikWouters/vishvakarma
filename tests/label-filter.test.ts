import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

// revalidatePath only works inside a Next request context; stub it for tests.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { prisma } from "@/lib/db";
import { GLOBAL_LABELS_PROJECT_KEY } from "@/lib/boards";
import { addLabels, resolveLabelId } from "@/lib/labels";
import { boardHref } from "@/lib/boards";
import { POST as createTicket } from "@/app/api/tickets/route";

// The test files share one database; leave no global label behind.
const KEYS = [GLOBAL_LABELS_PROJECT_KEY, "LFA", "LFB"];
const clean = () => prisma.project.deleteMany({ where: { key: { in: KEYS } } });

async function project(key: string) {
  const p = await prisma.project.create({
    data: { name: key, key, columns: { create: [{ name: "Open", order: 0 }] } },
    include: { columns: true },
  });
  return { id: p.id, columnId: p.columns[0].id };
}
type P = Awaited<ReturnType<typeof project>>;

const label = (p: P, name: string, isGlobal = false) =>
  prisma.label.create({ data: { name, projectId: p.id, isGlobal } });

async function create(body: unknown) {
  const res = await createTicket(
    new Request("http://test/api/tickets", { method: "POST", body: JSON.stringify(body) })
  );
  expect(res.status).toBe(201);
  const ticket = await res.json();
  const stored = await prisma.ticket.findUniqueOrThrow({
    where: { id: ticket.id },
    include: { labels: { orderBy: { name: "asc" } } },
  });
  // What the client is told is what was saved.
  expect(ticket.labels).toEqual(stored.labels);
  return (ticket.labels as { name: string }[]).map((l) => l.name);
}

describe("POST /api/tickets — labelIds (VSK-49 FR14)", () => {
  let vsk: P, a: P, b: P;
  beforeEach(async () => {
    await clean();
    vsk = await project(GLOBAL_LABELS_PROJECT_KEY);
    a = await project("LFA");
    b = await project("LFB");
  });
  afterAll(clean);

  it("saves and returns own and global labels, sorted by name", async () => {
    const own = await label(a, "zulu");
    const glob = await label(vsk, "alpha", true);
    const names = await create({ columnId: a.columnId, title: "t", labelIds: [own.id, glob.id, own.id] });
    expect(names).toEqual(["alpha", "zulu"]);
  });

  it("creates the ticket but ignores labels its project can't use", async () => {
    const own = await label(a, "own");
    const foreign = await label(b, "foreign");
    const vskLocal = await label(vsk, "vsk-local");
    const deleted = await label(a, "deleted");
    await prisma.label.delete({ where: { id: deleted.id } });
    const others = [foreign.id, vskLocal.id, deleted.id, 7, null];
    expect(await create({ columnId: a.columnId, title: "t", labelIds: [own.id, ...others] })).toEqual(["own"]);
    expect(await create({ columnId: a.columnId, title: "t", labelIds: others })).toEqual([]);
  });

  it("returns an empty list without labelIds, or when it is not an array", async () => {
    const own = await label(a, "own");
    expect(await create({ columnId: a.columnId, title: "t" })).toEqual([]);
    expect(await create({ columnId: a.columnId, title: "t", labelIds: own.id })).toEqual([]);
  });
});

describe("resolveLabelId — the label in the board address (VSK-49 FR5/FR6)", () => {
  const labels = [{ id: "l1" }, { id: "l2" }];

  it("accepts a label the project can use", () => {
    expect(resolveLabelId(labels, "l2")).toBe("l2");
  });

  it("means 'all labels' when absent, empty, unknown or repeated", () => {
    for (const value of [undefined, "", "deleted", ["l1", "l2"], ["l1"]]) {
      expect(resolveLabelId(labels, value)).toBeNull();
    }
    expect(resolveLabelId([], "l1")).toBeNull();
  });
});

describe("addLabels — the filter list after a ticket is saved (VSK-49 FR4)", () => {
  const l = (name: string) => ({ id: name.toLowerCase(), name });

  it("adds only missing labels, sorted by name regardless of case", () => {
    const list = [l("Bug"), l("KidLock")];
    expect(addLabels(list, [l("Bug"), l("claude")]).map((x) => x.name)).toEqual([
      "Bug",
      "claude",
      "KidLock",
    ]);
    expect(addLabels(list, [l("Bug")])).toBe(list);
  });
});

describe("boardHref (VSK-49 FR5)", () => {
  it("adds the label only when there is one", () => {
    expect(boardHref("p", "analysis")).toBe("/projects/p/board/analysis");
    expect(boardHref("p", "analysis", null)).toBe("/projects/p/board/analysis");
    expect(boardHref("p", "acceptance", "l1")).toBe("/projects/p/board/acceptance?label=l1");
  });
});
