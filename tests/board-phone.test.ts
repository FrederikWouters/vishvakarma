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
async function render() {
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
          labels: [],
          initialLabelId: null,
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
