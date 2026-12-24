// @vitest-environment jsdom
//
// VSK-52: the board on a phone, and touch on every screen. jsdom has no layout, so
// what is visible is checked in a real browser; this is about behaviour.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const opened = vi.hoisted(() => [] as string[]);
vi.mock("next/dynamic", () => ({
  default: () =>
    function Window({ ticket }: { ticket: { id: string } }) {
      opened.push(ticket.id);
      return null;
    },
}));
import Board from "@/components/Board";
import { DialogProvider } from "@/components/Dialogs";

let root: Root;
let host: HTMLElement;
let phone: boolean;

const ticket = (id: string, columnId: string, number: number) => ({
  id, title: id, excerpt: null, order: number, number, columnId, labels: [],
});
async function render(initialColumnId: string | null = null, initialLabelId: string | null = null) {
  const names = { c1: "Open", c2: "Analysing", c3: "Analysed" };
  const sequence = Object.entries(names).map(([id, name]) => ({ id, name, board: "analysis" }));
  await act(async () =>
    root.render(
      createElement(
        DialogProvider,
        null,
        createElement(Board, {
          projectId: "p",
          projectKey: "VSK",
          board: "analysis",
          sequence: [...sequence, { id: "d1", name: "To Develop", board: "development" }],
          labels: [{ id: "l1", name: "bug", color: "#ef4444" }],
          initialLabelId,
          initialColumnId,
          initialColumns: sequence.map(({ id, name }, order) => ({
            id, name, order,
            tickets: id === "c2" ? [ticket("a", id, 1), ticket("b", id, 2)] : [],
          })),
        })
      )
    )
  );
}
const $ = <T extends HTMLElement>(s: string) => host.querySelector<T>(s)!;
const card = (id: string) => $(`[data-ticket-id="${id}"]`);
const wait = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  phone = true;
  opened.length = 0;
  vi.stubGlobal("matchMedia", () => ({
    matches: phone,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
  document.elementFromPoint = () => null;
  Element.prototype.scrollIntoView = () => {};
  window.history.pushState(null, "", "/projects/p/board/analysis");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("touching a ticket", () => {
  const pointer = (type: string, target: EventTarget, pointerType: string, x: number) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType, clientX: x, clientY: 5,
      })
    );
  const lifted = () => document.body.classList.contains("board-dragging");

  for (const type of ["touch", "pen"])
    it(`never lifts it, and a slow tap opens it (${type})`, async () => {
      await render();
      await act(async () => void pointer("pointerdown", card("a"), type, 5));
      await wait(400);
      expect(lifted()).toBe(false);
      await act(async () => {
        pointer("pointerup", window, type, 5);
        card("a").click();
      });
      expect(opened).toContain("a");
      await act(async () => {
        pointer("pointerdown", card("a"), type, 5);
        pointer("pointermove", window, type, 60);
      });
      expect(lifted()).toBe(false);
    });

  it("still drags with a mouse, on the same device", async () => {
    await render();
    await act(async () => {
      pointer("pointerdown", card("a"), "touch", 5);
      pointer("pointerup", window, "touch", 5);
      pointer("pointerdown", card("a"), "mouse", 5);
      pointer("pointermove", window, "mouse", 60);
    });
    expect(lifted()).toBe(true);
    await act(async () => void pointer("pointercancel", window, "mouse", 60));
    expect(lifted()).toBe(false);
  });
});

const list = () => $<HTMLSelectElement>(".column-bar select");
const shownColumns = () =>
  [...host.querySelectorAll<HTMLElement>(".column:not(.phone-hidden)")].map((c) => c.dataset.colId);
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await wait();
};
const step = (id: string, name: string) => card(id).querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
const messages = () => [...host.querySelectorAll('[role="status"]')].map((e) => e.textContent).join();

describe("the column list", () => {
  it("shows the first column, or the one in the address", async () => {
    await render();
    expect(shownColumns()).toEqual(["c1"]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await render("c2");
    expect(shownColumns()).toEqual(["c2"]);
    expect([...list().options].map((o) => o.text)).toEqual(["Open (0)", "Analysing (2)", "Analysed (0)"]);
  });

  it("says why a column is empty when there is a filter", async () => {
    await render("c1");
    const text = () => $(".column:not(.phone-hidden) .column-empty").textContent;
    expect(text()).toBe("No tickets in this column.");
    await act(async () => root.unmount());
    root = createRoot(host);
    await render("c2", "l1");
    expect(text()).toBe("No tickets with this label in this column.");
  });

  it("keeps the choice in the address, without a step in the history", async () => {
    await render();
    const steps = window.history.length;
    await act(async () => {
      list().value = "c2";
      list().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(shownColumns()).toEqual(["c2"]);
    expect(location.search).toBe("?column=c2");
    expect(window.history.length).toBe(steps);
  });
});

describe("Back and Advance", () => {
  it("name the column, also across boards", async () => {
    await render("c2");
    expect(step("a", "Back to Open").textContent).toContain("Open");
    await click(step("a", "Advance to Analysed"));
    expect(step("a", "Advance to To Develop").textContent).toContain("To Develop");
  });

  it("ignore the second tap of a double tap, which would move the next ticket", async () => {
    await render("c2");
    await act(async () => {
      step("a", "Advance to Analysed").click();
    });
    await click(step("b", "Advance to Analysed"));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(messages()).toContain("VSK-1 moved to Analysed");
    expect(document.activeElement).toBe(list());
    await wait(500);
    await click(step("b", "Advance to Analysed"));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("do not open the next ticket with the second tap, but do with a later one", async () => {
    await render("c2");
    await act(async () => step("a", "Advance to Analysed").click());
    await click(card("b").querySelector<HTMLElement>(".ticket-title")!);
    expect(opened).toEqual([]);
    await wait(500);
    await click(card("b").querySelector<HTMLElement>(".ticket-title")!);
    expect(opened).toContain("b");
  });

  it("nor do Move up and Move down, which are on top of the tickets", async () => {
    await render("c2");
    await click(card("a").querySelector<HTMLElement>(".ticket-menu-btn")!);
    const down = [...host.querySelectorAll<HTMLElement>(".ticket-menu-item")].find((b) =>
      b.textContent!.includes("Move down")
    )!;
    await click(down);
    await click(card("b").querySelector<HTMLElement>(".ticket-title")!);
    expect(opened).toEqual([]);
  });

  it("follow every click on a wide screen, as before", async () => {
    phone = false;
    await render();
    await act(async () => step("a", "Advance to Analysed").click());
    await click(step("b", "Advance to Analysed"));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("do not say that a ticket moved when it did not", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    await render("c2");
    await click(step("a", "Advance to Analysed"));
    expect(messages()).not.toContain("moved");
    expect(host.textContent).toContain("Couldn't move ticket");
  });
});

it("a new ticket goes in the shown column, comes into view and gets the focus", async () => {
  const scrolled: Element[] = [];
  Element.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  // jsdom has no layout; here everything counts as visible.
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get: () => host });
  const created = { id: "n", title: "New", order: 9, number: 9, columnId: "c2", labels: [] };
  const post = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => created }));
  vi.stubGlobal("fetch", post);
  await render("c2");
  await click($(".column-bar .btn"));
  const input = $<HTMLInputElement>('[role="dialog"] input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "New");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click($('[role="dialog"] .btn-primary'));
  expect(JSON.parse(String(post.mock.calls[0][1].body)).columnId).toBe("c2");
  expect(scrolled).toEqual([card("n")]);
  expect(document.activeElement).toBe(card("n").querySelector(".ticket-menu-btn"));
  expect(messages()).toContain("VSK-9 added");
});
