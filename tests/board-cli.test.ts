import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { prisma } from "@/lib/db";
import { GLOBAL_LABELS_PROJECT_KEY } from "@/lib/boards";

// scripts/board.ts loads the repo-root .env when DATABASE_URL is not set, and
// that .env can point at the live board. So always pass the test database
// explicitly, and stop if there is none.
function board(...args: string[]) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set to the throwaway test database");
  const r = spawnSync("npx", ["tsx", "scripts/board.ts", ...args], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

const KEYS = [GLOBAL_LABELS_PROJECT_KEY, "CLI"];
const clean = () => prisma.project.deleteMany({ where: { key: { in: KEYS } } });

describe("scripts/board.ts — global labels (VSK-48)", () => {
  let globalId: string;
  let localId: string;

  beforeAll(async () => {
    await clean();
    const vsk = await prisma.project.create({ data: { name: "V", key: GLOBAL_LABELS_PROJECT_KEY } });
    const cli = await prisma.project.create({
      data: { name: "C", key: "CLI", columns: { create: [{ name: "Open", order: 0 }] } },
      include: { columns: true },
    });
    const mk = (projectId: string, name: string, isGlobal = false) =>
      prisma.label.create({ data: { name, projectId, isGlobal, color: "#10b981" } });
    globalId = (await mk(vsk.id, "Claude", true)).id;
    localId = (await mk(cli.id, "Mine")).id;
    await mk(vsk.id, "VskOnly");
    await prisma.ticket.create({
      data: { title: "t", number: 1, order: 0, projectId: cli.id, columnId: cli.columns[0].id },
    });
  });
  afterAll(clean);

  it("label-apply finds global and own labels, but not another project's (FR16)", async () => {
    expect(board("label-apply", "CLI-1", "--label", "claude")).toMatchObject({ code: 0 });
    expect(board("label-apply", "CLI-1", "--label", "mine")).toMatchObject({ code: 0 });
    expect(board("label-apply", "CLI-1", "--label", "VskOnly").code).toBe(1);
    const t = await prisma.ticket.findFirstOrThrow({
      where: { project: { key: "CLI" } },
      include: { labels: true },
    });
    expect(t.labels.map((l) => l.id).sort()).toEqual([globalId, localId].sort());
  }, 30_000);

  it("label-create with a global name changes nothing, also on VSK (FR18)", async () => {
    const before = await prisma.label.findMany({ orderBy: { id: "asc" } });
    for (const key of ["CLI", GLOBAL_LABELS_PROJECT_KEY]) {
      const r = board("label-create", "--project", key, "--name", "claude", "--color", "#ef4444");
      expect(r.code).toBe(0);
      expect(r.out).toContain("already exists as a global label");
    }
    expect(await prisma.label.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  }, 30_000);

  it("label-create still creates a local label", async () => {
    expect(board("label-create", "--project", "CLI", "--name", "New").code).toBe(0);
    const l = await prisma.label.findFirstOrThrow({ where: { name: "New", project: { key: "CLI" } } });
    expect(l.isGlobal).toBe(false);
  }, 30_000);
});

describe("scripts/board.ts list — same order as the board (VSK-46 FR15)", () => {
  const cleanList = () => prisma.project.deleteMany({ where: { key: "LST" } });

  beforeAll(async () => {
    await cleanList();
    const p = await prisma.project.create({
      data: {
        name: "L",
        key: "LST",
        columns: { create: [{ name: "Open", order: 0 }, { name: "Closed", board: "acceptance", order: 1 }] },
        labels: { create: { name: "claude" } },
      },
      include: { columns: { orderBy: { order: "asc" } }, labels: true },
    });
    const [open, closed] = p.columns;
    const claude = { connect: { id: p.labels[0].id } };
    // [number, column, position, Claude?]; 4 and 3 share a position.
    for (const [number, col, order, isClaude] of [
      [1, open, 0, true],
      [4, open, 1, false],
      [3, open, 1, false],
      [2, open, 2, true],
      [5, closed, 0, true],
      [6, closed, 1, false],
    ] as const) {
      await prisma.ticket.create({
        data: {
          title: `t${number}`, number, order, projectId: p.id, columnId: col.id,
          ...(isClaude && { labels: claude }),
        },
      });
    }
  });
  afterAll(cleanList);

  it("lists Claude tickets last in Open, stored order in Closed, in the same format", () => {
    const r = board("list", "--project", "LST");
    expect(r.code).toBe(0);
    const lines = r.out.split("\n").filter((l) => l.startsWith("LST-"));
    expect(lines.map((l) => l.split("|")[0].trim())).toEqual([
      "LST-3", "LST-4", "LST-1", "LST-2", "LST-5", "LST-6",
    ]);
    expect(lines[0]).toBe("LST-3  | analysis   | Open       | t3");
  }, 30_000);
});
