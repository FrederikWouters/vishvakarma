import { describe, it, expect } from "vitest";
import {
  computeDropBeforeId,
  limitDropPosition,
  planDrop,
  planMove,
  autoScrollDir,
  groupClaudeLast,
} from "@/lib/dragOrder";

// VSK-14: the decision logic behind the custom pointer-drag. The interaction
// (capture, elementFromPoint, rAF, snap) is browser-only and covered manually;
// these lock the pure rules.
describe("computeDropBeforeId (midpoint rule)", () => {
  // Three cards of 40px with 8px between them; midpoints 20, 68 and 116.
  const cards = [
    { id: "a", top: 0, height: 40 },
    { id: "b", top: 48, height: 40 },
    { id: "c", top: 96, height: 40 },
  ];

  it("above a card's midpoint drops before that card", () => {
    expect(computeDropBeforeId(60, cards)).toBe("b");
  });

  it("below the midpoint drops before the next card", () => {
    expect(computeDropBeforeId(75, cards)).toBe("c");
  });

  it("below the midpoint of the last card, or in an empty column, appends (null)", () => {
    expect(computeDropBeforeId(130, cards)).toBeNull();
    expect(computeDropBeforeId(10, [])).toBeNull();
  });

  it("exactly at the midpoint counts as above (before the card)", () => {
    expect(computeDropBeforeId(68, cards)).toBe("b");
  });

  it("between two cards drops there, not at the end (VSK-46)", () => {
    expect(computeDropBeforeId(44, cards)).toBe("b");
  });

  it("keeps the position while the pointer is over the opened gap (VSK-46)", () => {
    // The gap before b pushed b and c down by 48px; the pointer did not move.
    const withGap = cards.map((c, i) => (i === 0 ? c : { ...c, top: c.top + 48 }));
    expect(computeDropBeforeId(50, cards)).toBe("b");
    expect(computeDropBeforeId(50, withGap)).toBe("b");
  });
});

// VSK-46. Lower-case ids are ordinary tickets, upper-case ids Claude tickets.
type T = { id: string; columnId: string; labels: { name: string }[] };
const ticket = (id: string, columnId: string): T => ({
  id,
  columnId,
  labels: id === id.toUpperCase() ? [{ name: "Claude" }] : [],
});
const col = (name: string, ids: string) => ({
  id: name,
  name,
  tickets: [...ids].map((id) => ticket(id, name)),
});
const stored = (columns: { name: string; tickets: T[] }[], name: string) =>
  columns.find((c) => c.name === name)!.tickets.map((t) => t.id).join("");

describe("limitDropPosition", () => {
  // `moved` is not part of the displayed list.
  const limit = (displayed: string, moved: string, before: string | null, name = "Open") =>
    limitDropPosition(col(name, displayed).tickets, ticket(moved, name), before, name);

  it("keeps a position inside the ticket's own group", () => {
    expect(limit("abXY", "m", "b")).toBe("b");
    expect(limit("abXY", "M", "Y")).toBe("Y");
    expect(limit("abXY", "M", null)).toBeNull();
  });

  it("puts an ordinary ticket directly above the Claude group at the lowest", () => {
    expect(limit("abXY", "m", "X")).toBe("X");
    expect(limit("abXY", "m", "Y")).toBe("X");
    expect(limit("abXY", "m", null)).toBe("X");
  });

  it("puts a Claude ticket at the top of the Claude group at the highest", () => {
    expect(limit("abXY", "M", "a")).toBe("X");
    expect(limit("ab", "M", "a")).toBeNull();
  });

  it("does not limit a column without the other group, or an empty one", () => {
    expect(limit("ab", "m", null)).toBeNull();
    expect(limit("XY", "M", "X")).toBe("X");
    expect(limit("XY", "m", null)).toBe("X");
    expect(limit("", "m", null)).toBeNull();
    expect(limit("", "M", null)).toBeNull();
  });

  it("does not limit anything in Closed, but does in Cancelled", () => {
    expect(limit("aXb", "m", null, "Closed")).toBeNull();
    expect(limit("aXb", "M", "a", "Closed")).toBe("a");
    expect(limit("abX", "m", null, "Cancelled")).toBe("X");
  });

  it("treats a ticket that is no longer there as the end", () => {
    expect(limit("abX", "m", "zz")).toBe("X");
  });
});

describe("planDrop", () => {
  it("saves the whole column in the order shown", () => {
    const plan = planDrop([col("Open", "XabYc")], "c", "Open", "a")!;
    expect(stored(plan.columns, "Open")).toBe("cabXY");
    expect(plan.saves).toEqual([{ columnId: "Open", orderedIds: [..."cabXY"] }]);
  });

  it("limits the drop to the ticket's own group", () => {
    expect(stored(planDrop([col("Open", "abcX")], "a", "Open", null)!.columns, "Open")).toBe("bcaX");
    expect(stored(planDrop([col("Open", "abXY")], "Y", "Open", "a")!.columns, "Open")).toBe("abYX");
  });

  it("between columns: groups the target, keeps the source's stored order", () => {
    const before = [col("Open", "XabY"), col("Analysing", "PqR")];
    const plan = planDrop(before, "a", "Analysing", null)!;
    expect(plan.saves).toEqual([
      { columnId: "Analysing", orderedIds: [..."qaPR"] },
      { columnId: "Open", orderedIds: [..."XbY"] },
    ]);
    expect(stored(plan.columns, "Open")).toBe("XbY");
    expect(plan.columns[1].tickets[1].columnId).toBe("Analysing");
    expect(stored(before, "Open")).toBe("XabY"); // input unchanged
  });

  it("saves an empty source column too", () => {
    const plan = planDrop([col("Open", "a"), col("Analysing", "")], "a", "Analysing", null)!;
    expect(plan.saves[1]).toEqual({ columnId: "Open", orderedIds: [] });
  });

  it("does nothing when the ticket stays where it is shown", () => {
    const cols = [col("Open", "XabY")]; // shown as abXY
    expect(planDrop(cols, "a", "Open", "a")).toBeNull();
    expect(planDrop(cols, "a", "Open", "b")).toBeNull();
    expect(planDrop(cols, "b", "Open", "X")).toBeNull();
    expect(planDrop(cols, "b", "Open", null)).toBeNull();
    expect(planDrop(cols, "X", "Open", "a")).toBeNull();
    expect(planDrop(cols, "Y", "Open", null)).toBeNull();
  });

  it("places freely in Closed", () => {
    const plan = planDrop([col("Closed", "aXb")], "a", "Closed", null)!;
    expect(plan.saves[0].orderedIds.join("")).toBe("Xba");
  });

  it("does nothing for an unknown ticket or column", () => {
    expect(planDrop([col("Open", "a")], "zz", "Open", null)).toBeNull();
    expect(planDrop([col("Open", "a")], "a", "Nope", null)).toBeNull();
  });
});

describe("planMove (⋯-menu Move up/down)", () => {
  const move = (name: string, ids: string, id: string, dir: "up" | "down") => {
    const plan = planMove([col(name, ids)], name, id, dir);
    return plan && plan.saves[0].orderedIds.join("");
  };

  it("swaps with the neighbour shown and saves the whole column", () => {
    expect(move("Open", "XabY", "b", "up")).toBe("baXY");
    expect(move("Open", "XabY", "a", "down")).toBe("baXY");
    expect(move("Open", "XabY", "Y", "up")).toBe("abYX");
  });

  it("stops at both ends and at the border between the groups", () => {
    expect(move("Open", "abXY", "a", "up")).toBeNull();
    expect(move("Open", "abXY", "b", "down")).toBeNull();
    expect(move("Open", "abXY", "X", "up")).toBeNull();
    expect(move("Open", "abXY", "Y", "down")).toBeNull();
  });

  it("has no border in Closed", () => {
    expect(move("Closed", "abXY", "b", "down")).toBe("aXbY");
    expect(move("Closed", "abXY", "X", "up")).toBe("aXbY");
  });

  it("does nothing for an unknown ticket and never changes its input", () => {
    expect(move("Open", "ab", "zz", "up")).toBeNull();
    const cols = [col("Open", "ab")];
    planMove(cols, "Open", "a", "down");
    expect(stored(cols, "Open")).toBe("ab");
  });
});

// VSK-49: a label filter hides tickets, but every save holds the full column.
// Hidden tickets are written as h, i, j (ordinary) and H, I, J (Claude).
describe("planDrop and planMove with hidden tickets", () => {
  const isVisible = (t: { id: string }) => !/[hij]/i.test(t.id);
  const drop = (name: string, ids: string, id: string, before: string | null) =>
    planDrop([col(name, ids)], id, name, before, isVisible)?.saves[0].orderedIds.join("") ?? null;
  const move = (name: string, ids: string, id: string, dir: "up" | "down") =>
    planMove([col(name, ids)], name, id, dir, isVisible)?.saves[0].orderedIds.join("") ?? null;

  it("a drag saves every ticket, hidden ones included, in the order shown", () => {
    expect(drop("Open", "HahbiXcj", "c", "a")).toBe("cahbijHX");
  });

  it("lands directly above the visible ticket it is dropped on", () => {
    expect(drop("Open", "ahibc", "c", "b")).toBe("ahicb");
    expect(drop("Open", "ahibc", "a", "c")).toBe("hibac");
    expect(drop("Open", "ahbic", "c", "b")).toBe("ahcbi");
  });

  it("at the end lands at the end of the ticket's own group", () => {
    expect(drop("Open", "abhHX", "a", null)).toBe("bhaHX");
    expect(drop("Open", "abhHX", "a", "X")).toBe("bhaHX");
    expect(drop("Open", "abhHI", "a", null)).toBe("bhaHI"); // all Claude tickets hidden
    expect(drop("Open", "aXYH", "X", null)).toBe("aYHX");
  });

  it("drops anywhere in Closed", () => {
    expect(drop("Closed", "aXhbH", "a", null)).toBe("XhbHa");
    expect(drop("Closed", "aHhXb", "b", "X")).toBe("aHhbX");
  });

  it("does nothing when dropped in the same place among the visible tickets", () => {
    expect(drop("Open", "ahbiXH", "a", "b")).toBeNull();
    expect(drop("Open", "ahbiXH", "a", "a")).toBeNull();
    expect(drop("Open", "ahbiXH", "b", null)).toBeNull();
    expect(drop("Open", "ahbiXH", "X", null)).toBeNull();
    expect(drop("Open", "hai", "a", null)).toBeNull();
  });

  it("between columns: both lists are complete, also in a column that looks empty", () => {
    const plan = planDrop(
      [col("Open", "Hahb"), col("Analysing", "iJj")],
      "a",
      "Analysing",
      null,
      isVisible
    )!;
    expect(plan.saves).toEqual([
      { columnId: "Analysing", orderedIds: [..."ijaJ"] },
      { columnId: "Open", orderedIds: [..."Hhb"] },
    ]);
  });

  it("Move passes the hidden tickets and saves every ticket", () => {
    expect(move("Open", "ahibH", "b", "up")).toBe("bahiH");
    expect(move("Open", "ahibjcH", "a", "down")).toBe("hibajcH");
    expect(move("Open", "aXHIY", "X", "down")).toBe("aHIYX");
  });

  it("Move stops when no visible ticket of the same group is left", () => {
    expect(move("Open", "hab", "a", "up")).toBeNull();
    expect(move("Open", "abhX", "b", "down")).toBeNull();
    expect(move("Open", "aHX", "X", "up")).toBeNull();
    expect(move("Closed", "abhX", "b", "down")).toBe("ahXb");
  });
});

describe("autoScrollDir (edge proximity)", () => {
  // Range 0..1000, band 48.
  it("scrolls toward the start near the start edge", () => {
    expect(autoScrollDir(20, 0, 1000, 48)).toBe(-1);
  });

  it("scrolls toward the end near the end edge", () => {
    expect(autoScrollDir(980, 0, 1000, 48)).toBe(1);
  });

  it("does not scroll in the middle", () => {
    expect(autoScrollDir(500, 0, 1000, 48)).toBe(0);
  });

  it("does not scroll exactly at the band boundary", () => {
    expect(autoScrollDir(48, 0, 1000, 48)).toBe(0);
    expect(autoScrollDir(952, 0, 1000, 48)).toBe(0);
  });
});

// VSK-46: Claude tickets are shown below all others, except in Closed.
describe("groupClaudeLast", () => {
  const t = (id: string, ...labels: string[]) => ({ id, labels: labels.map((name) => ({ name })) });
  const ids = (tickets: { id: string }[]) => tickets.map((x) => x.id).join("");

  it("puts Claude tickets last and keeps the order within both groups", () => {
    const list = [t("a", "Claude"), t("b"), t("c", "Claude"), t("d", "bug")];
    expect(ids(groupClaudeLast(list, "Open"))).toBe("bdac");
  });

  it("returns to the stored order when the label is removed", () => {
    expect(ids(groupClaudeLast([t("a", "Claude"), t("b"), t("c")], "Open"))).toBe("bca");
    expect(ids(groupClaudeLast([t("a"), t("b"), t("c")], "Open"))).toBe("abc");
  });

  it("matches the whole name in any case, also next to other labels", () => {
    const list = [t("a", "bug", "claude"), t("b", "CLAUDE"), t("c", "Claude Code"), t("d")];
    expect(ids(groupClaudeLast(list, "Developing"))).toBe("cdab");
  });

  it("leaves Closed in stored order but groups Cancelled and Accepted", () => {
    const list = [t("a", "Claude"), t("b")];
    expect(ids(groupClaudeLast(list, "Closed"))).toBe("ab");
    expect(ids(groupClaudeLast(list, "Cancelled"))).toBe("ba");
    expect(ids(groupClaudeLast(list, "Accepted"))).toBe("ba");
  });

  it("handles an empty column and never changes its input", () => {
    expect(groupClaudeLast([], "Open")).toEqual([]);
    const list = [t("a", "Claude"), t("b")];
    const result = groupClaudeLast(list, "Open");
    expect(ids(list)).toBe("ab");
    expect(result[1]).toBe(list[0]);
    expect(groupClaudeLast(list, "Closed")).not.toBe(list);
  });
});
