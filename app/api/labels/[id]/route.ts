import { NextResponse } from "next/server";
import type { Label } from "@prisma/client";
import { prisma } from "@/lib/db";
import { GLOBAL_LABELS_PROJECT_KEY } from "@/lib/boards";
import { availableLabelsWhere, sameLabelName } from "@/lib/labels";
import { LIMITS } from "@/lib/limits";
import { revalidateBoards, revalidateSettings } from "@/lib/revalidate";

const ticketCount = (n: number) => `${n} ticket${n === 1 ? "" : "s"}`;

// Which projects have tickets with this label, and how many.
async function labelUsage(labelId: string) {
  const withLabel = { labels: { some: { id: labelId } } };
  const projects = await prisma.project.findMany({
    where: { tickets: { some: withLabel } },
    orderBy: { key: "asc" },
    select: {
      id: true,
      key: true,
      name: true,
      _count: { select: { tickets: { where: withLabel } } },
    },
  });
  return projects.map((p) => ({
    projectId: p.id,
    projectKey: p.key,
    projectName: p.name,
    ticketCount: p._count.tickets,
  }));
}

// Switch a label between local and global (VSK-48). Either way only the label's
// own row changes; its ticket links are never touched.
async function setGlobal(label: Label, isGlobal: boolean) {
  if (label.isGlobal === isGlobal) return NextResponse.json(label);

  let projectId: string;
  if (isGlobal) {
    const owner = await prisma.project.findUnique({ where: { key: GLOBAL_LABELS_PROJECT_KEY } });
    if (!owner) {
      return NextResponse.json(
        {
          error: `Can't make "${label.name}" global: there is no project with key ${GLOBAL_LABELS_PROJECT_KEY} to hold it`,
        },
        { status: 409 }
      );
    }
    const others = await prisma.label.findMany({
      where: { id: { not: label.id } },
      orderBy: [{ project: { key: "asc" } }, { name: "asc" }],
      include: { project: true, _count: { select: { tickets: true } } },
    });
    const clashes = others.filter((l) => sameLabelName(l.name, label.name));
    if (clashes.length > 0) {
      const list = clashes
        .map(
          (l) =>
            `${l.project.name} (${l.project.key}) has a label "${l.name}" on ${ticketCount(l._count.tickets)}`
        )
        .join(" and ");
      return NextResponse.json(
        {
          error: `Can't make "${label.name}" global: ${list}. Rename or delete ${clashes.length === 1 ? "it" : "them"} first.`,
        },
        { status: 409 }
      );
    }
    projectId = owner.id;
  } else {
    const usage = await labelUsage(label.id);
    if (usage.length > 1) {
      const list = usage
        .map((u) => `${u.projectName} (${u.projectKey}) on ${ticketCount(u.ticketCount)}`)
        .join(" and ");
      return NextResponse.json(
        { error: `Can't switch "${label.name}" to local: it is used in ${list}.` },
        { status: 409 }
      );
    }
    // Follow the tickets, so an accidental "Make global" can be undone.
    projectId = usage[0]?.projectId ?? label.projectId;
  }

  const updated = await prisma.label.update({
    where: { id: label.id },
    data: { isGlobal, projectId },
  });
  revalidateBoards();
  revalidateSettings();
  return NextResponse.json(updated);
}

// GET /api/labels/[id] — a label with its ticket count per project.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const label = await prisma.label.findUnique({ where: { id } });
  if (!label) {
    return NextResponse.json({ error: "Label not found" }, { status: 404 });
  }
  return NextResponse.json({ ...label, usage: await labelUsage(id) });
}

// PATCH /api/labels/[id] — rename and/or recolor a label, or (in a separate
// call) switch it between local and global with { isGlobal }.
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = await req.json().catch(() => null);

  const data: { name?: string; color?: string } = {};
  if (typeof body?.name === "string" && body.name.trim()) data.name = body.name.trim();
  if (typeof body?.color === "string" && body.color.trim()) data.color = body.color.trim();

  if (body?.isGlobal !== undefined) {
    if (typeof body.isGlobal !== "boolean" || body.name !== undefined || body.color !== undefined) {
      return NextResponse.json(
        { error: "isGlobal must be true or false and can't be combined with name or color" },
        { status: 400 }
      );
    }
    const label = await prisma.label.findUnique({ where: { id } });
    if (!label) {
      return NextResponse.json({ error: "Label not found" }, { status: 404 });
    }
    return setGlobal(label, body.isGlobal);
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }
  if (data.name && data.name.length > LIMITS.labelName) {
    return NextResponse.json(
      { error: `Label name must be ${LIMITS.labelName} characters or fewer` },
      { status: 400 }
    );
  }

  const existing = await prisma.label.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Label not found" }, { status: 404 });
  }

  // A rename can collide with a label of the same name in the project, or, when
  // either of the two is global, with one in any project regardless of case.
  if (data.name && data.name !== existing.name) {
    const newName = data.name;
    const others = await prisma.label.findMany({
      where: {
        id: { not: id },
        ...(existing.isGlobal ? {} : availableLabelsWhere(existing.projectId)),
      },
      include: { project: true },
    });
    const clash = others.find((l) =>
      existing.isGlobal || l.isGlobal ? sameLabelName(l.name, newName) : l.name === newName
    );
    if (clash) {
      return NextResponse.json(
        {
          error: `A ${clash.isGlobal ? "global " : ""}label named "${clash.name}" already exists in ${clash.project.name} (${clash.project.key})`,
        },
        { status: 409 }
      );
    }
  }

  const label = await prisma.label.update({ where: { id }, data });
  // Rename/recolor shows on ticket chips too, so refresh boards.
  revalidateBoards();
  revalidateSettings();
  return NextResponse.json(label);
}

// DELETE /api/labels/[id] — delete a label; Prisma removes its ticket links.
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await prisma.label.delete({ where: { id } });
    revalidateBoards();
    revalidateSettings();
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Label not found" }, { status: 404 });
  }
}
