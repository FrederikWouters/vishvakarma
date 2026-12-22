import { describe, it, expect } from "vitest";
import { deleteGlobalMessage, globalLabels, placeLabel } from "@/lib/settingsLabels";

// VSK-48: how Settings keeps its project list in step with a label that is
// switched between local and global.
const label = (id: string, name: string, isGlobal = false) => ({
  id,
  name,
  color: "#111111",
  isGlobal,
});
const setup = () => [
  { id: "gan", key: "GAN", name: "Ganesh", labels: [label("bug", "bug"), label("kid", "KidLock")] },
  { id: "vsh", key: "VSH", name: "Vishnu", labels: [] },
  {
    id: "vsk",
    key: "VSK",
    name: "Vishvakarma",
    labels: [label("claude", "Claude", true), label("ui", "ui")],
  },
];
const names = (projects: ReturnType<typeof setup>, id: string) =>
  projects.find((p) => p.id === id)!.labels.map((l) => l.name);

describe("placeLabel", () => {
  it("moves a label made global to Vishvakarma, sorted by name regardless of case", () => {
    const next = placeLabel(setup(), { ...label("bug", "bug", true), projectId: "vsk" });
    expect(names(next, "gan")).toEqual(["KidLock"]);
    expect(names(next, "vsk")).toEqual(["bug", "Claude", "ui"]);
    expect(next[2].labels[0].isGlobal).toBe(true);
  });

  it("moves a label switched off to the project whose tickets use it", () => {
    const next = placeLabel(setup(), { ...label("claude", "Claude"), projectId: "vsh" });
    expect(names(next, "vsk")).toEqual(["ui"]);
    expect(next[1].labels).toEqual([label("claude", "Claude")]);
  });

  it("updates a label in place when its project does not change", () => {
    const next = placeLabel(setup(), { ...label("claude", "Claude"), projectId: "vsk" });
    expect(names(next, "vsk")).toEqual(["Claude", "ui"]);
    expect(next[2].labels[0].isGlobal).toBe(false);
  });

  it("adds a global label this page did not know about yet", () => {
    const next = placeLabel(setup(), { ...label("new", "Android", true), projectId: "vsk" });
    expect(names(next, "vsk")).toEqual(["Android", "Claude", "ui"]);
  });

  it("does not change its input", () => {
    const before = setup();
    placeLabel(before, { ...label("bug", "bug", true), projectId: "vsk" });
    expect(before).toEqual(setup());
  });
});

describe("globalLabels", () => {
  it("returns the owning project and only its global labels", () => {
    const { owner, labels } = globalLabels(setup());
    expect(owner?.id).toBe("vsk");
    expect(labels.map((l) => l.name)).toEqual(["Claude"]);
  });

  it("is empty without a Vishvakarma project", () => {
    expect(globalLabels(setup().slice(0, 2))).toEqual({ owner: undefined, labels: [] });
  });
});

describe("deleteGlobalMessage", () => {
  it("names the ticket count per project (FR14)", () => {
    expect(
      deleteGlobalMessage("bug", [
        { projectKey: "GAN", projectName: "Ganesh", ticketCount: 3 },
        { projectKey: "VSH", projectName: "Vishnu", ticketCount: 1 },
      ])
    ).toBe(
      'Delete "bug"? It will be removed from 3 tickets in Ganesh (GAN) and 1 ticket in Vishnu (VSH).'
    );
  });

  it("says so when no ticket uses the label", () => {
    expect(deleteGlobalMessage("bug", [])).toBe('Delete "bug"? No tickets use it.');
  });
});
