// @vitest-environment jsdom
//
// VSK-52: the ticket window on a phone. It opens for reading; Edit makes the title
// and the text fields. The real window and editor with a fake server.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DialogProvider } from "@/components/Dialogs";
import TicketModal from "@/components/TicketModal";

const TEXT = "<p>Some text</p><details><summary>More</summary><p>Hidden</p></details>";
const bug = { id: "l1", name: "bug", color: "#ef4444" };

let root: Root;
let host: HTMLElement;
let phone: boolean;
let listeners: Set<() => void>;
let sent: Record<string, unknown>[];
let onClose: ReturnType<typeof vi.fn<() => void>>;

const wait = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const $ = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const button = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent!.startsWith(text))!;
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await wait();
};
const editor = () => $(".rte-editor");
const titleArea = () => $<HTMLTextAreaElement>("textarea.modal-input");
const change = (field: HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
const setPhone = async (value: boolean) => {
  phone = value;
  await act(async () => listeners.forEach((f) => f()));
  await wait();
};

async function render() {
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        DialogProvider,
        null,
        createElement(TicketModal, {
          projectId: "p",
          projectKey: "VSK",
          ticket: { id: "t1", title: "First", number: 1, columnId: "c1", order: 0, excerpt: null, labels: [bug] },
          sequence: [
            { id: "c1", name: "Open", board: "analysis" },
            { id: "c2", name: "Analysing", board: "analysis" },
          ],
          onClose,
          onKeepOpen: () => {},
          onSaved: () => {},
          mayCloseRef: { current: null },
        })
      )
    )
  );
  await wait();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  phone = true;
  listeners = new Set();
  sent = [];
  onClose = vi.fn<() => void>();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return phone;
    },
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  }));
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      sent.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ ...sent.at(-1), labels: [bug] }) };
    }
    return { ok: true, json: async () => (url.startsWith("/api/labels") ? [bug] : { description: TEXT }) };
  });
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("reading", () => {
  it("shows the title as a heading and the text, without any field or cursor", async () => {
    await render();
    expect($("h2.ticket-heading").textContent).toBe("First");
    expect(editor().textContent).toContain("Some text");
    expect(editor().getAttribute("contenteditable")).toBe("false");
    expect(editor().getAttribute("role")).toBeNull();
    expect($(".rte-toolbar")).toBeNull();
    expect(document.activeElement).toBe($('[role="dialog"]'));
  });

  it("can change the status without Edit; Save only works after a change", async () => {
    await render();
    expect(button("Save").disabled).toBe(true);
    await change($<HTMLSelectElement>(".ticket-meta select"), "c2");
    expect(button("Save").disabled).toBe(false);
    await click(button("Save"));
    expect(sent).toHaveLength(1);
    expect(sent[0].columnId).toBe("c2");
  });

  it("shows the labels, and the fields for them on request", async () => {
    await render();
    expect($(".ticket-meta > .chip").textContent).toBe("bug");
    expect($(".modal-newlabel")).toBeNull();
    await click(button("Labels"));
    expect(button("Labels").getAttribute("aria-expanded")).toBe("true");
    expect($(".modal-newlabel")).not.toBeNull();
  });
});

describe("Edit", () => {
  it("makes fields of the same text, and does not open the keyboard", async () => {
    await render();
    const before = editor();
    await click(button("Edit"));
    expect(editor()).toBe(before);
    expect(editor().getAttribute("contenteditable")).toBe("true");
    expect(editor().getAttribute("role")).toBe("textbox");
    expect($(".modal-head .rte-toolbar")).not.toBeNull();
    expect(document.activeElement).toBe($('[role="dialog"]'));
    expect(button("Edit")).toBeUndefined();
    expect(button("Save").disabled).toBe(true); // nothing has changed yet
  });

  it("keeps the title on one line of text", async () => {
    await render();
    await click(button("Edit"));
    await change(titleArea(), "One\ntwo");
    expect(titleArea().value).toBe("One two");
    await click(button("Save"));
    expect(sent[0].title).toBe("One two");
  });

  it("asks before closing with a change", async () => {
    await render();
    await click(button("Edit"));
    await change(titleArea(), "Other");
    await click($('[aria-label="Close"]'));
    expect(host.textContent).toContain("Discard changes?");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("turning or unfolding the phone", () => {
  it("keeps the editor, the text and the cursor in the title", async () => {
    await render();
    await click(button("Edit"));
    const before = editor();
    await change(titleArea(), "Changed title");
    await act(async () => {
      titleArea().focus();
      titleArea().setSelectionRange(3, 5);
    });
    await setPhone(false);
    const input = $<HTMLInputElement>("input.modal-input");
    expect(input.value).toBe("Changed title");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 5]);
    expect(editor()).toBe(before);
    expect($(".rte > .rte-toolbar")).not.toBeNull();

    await setPhone(true);
    expect(document.activeElement).toBe(titleArea());
    expect(titleArea().selectionStart).toBe(3);
    expect(editor()).toBe(before);
    expect($(".modal-head .rte-toolbar")).not.toBeNull();
  });

  it("goes on editing when the wide layout becomes a phone while typing", async () => {
    phone = false;
    await render();
    const input = $<HTMLInputElement>("input.modal-input");
    expect(document.activeElement).toBe(input); // as on every wide screen
    await setPhone(true);
    expect(document.activeElement).toBe(titleArea());
  });
});

describe("the wide layout", () => {
  it("is as it was: fields, a toolbar above the text, Cancel and Save", async () => {
    phone = false;
    await render();
    expect($(".rte > .rte-toolbar")).not.toBeNull();
    expect(editor().getAttribute("role")).toBe("textbox");
    expect(button("Cancel")).toBeDefined();
    expect(button("Edit")).toBeUndefined();
    expect(button("Save").disabled).toBe(false);
    expect($(".status-dropdown")).not.toBeNull();
  });
});

describe("while the layout changes", () => {
  const typeLabel = (name: string) => change($<HTMLInputElement>(".modal-newlabel input"), name);

  it("keeps a typed label name in view, because Save adds it", async () => {
    phone = false;
    await render();
    await typeLabel("urgent");
    await setPhone(true);
    expect($<HTMLInputElement>(".modal-newlabel input").value).toBe("urgent");
    await click(button("Labels")); // cannot hide it either
    expect($(".modal-newlabel")).not.toBeNull();
    await typeLabel("");
    expect($(".modal-newlabel")).not.toBeNull(); // not while the user is in it
    await click(button("Labels"));
    expect($(".modal-newlabel")).toBeNull();
  });

  it("puts the focus back in the window after a question, although the field is gone", async () => {
    phone = false;
    await render();
    const input = $<HTMLInputElement>("input.modal-input");
    await change(input, "Other");
    await click($('.modal [aria-label="Close"]'));
    await setPhone(true);
    await click(button("Keep editing"));
    expect(document.activeElement).toBe($(".ticket-window"));
  });
});

describe("the visible part of the screen", () => {
  it("brings the typed line into view for the keyboard, but not for zooming", async () => {
    // jsdom has no layout.
    Range.prototype.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    const area = Object.assign(new EventTarget(), { height: 640, offsetTop: 0, scale: 1 });
    vi.stubGlobal("visualViewport", area);
    await render();
    await click(button("Edit"));
    let scrolls = 0;
    const { editor: tiptap } = editor() as unknown as { editor: import("@tiptap/react").Editor };
    tiptap.on("transaction", ({ transaction }) => {
      if (transaction.scrolledIntoView) scrolls++;
    });
    await act(async () => editor().focus());
    const resize = async (values: object) => {
      scrolls = 0;
      Object.assign(area, values);
      await act(async () => void area.dispatchEvent(new Event("resize")));
      return scrolls;
    };
    expect(await resize({ height: 340 })).toBe(1); // the keyboard opens
    expect(await resize({ height: 212.5, scale: 1.6 })).toBe(0);
    expect(await resize({ height: 212.5, scale: 1.6 })).toBe(0); // the last event of a zoom
    expect(await resize({ height: 340, scale: 1 })).toBe(0);
    expect(await resize({ height: 640 })).toBe(1);
  });

  it("follows the keyboard, but not zooming in", async () => {
    const area = Object.assign(new EventTarget(), { height: 640, offsetTop: 0, scale: 1 });
    vi.stubGlobal("visualViewport", area);
    await render();
    const css = document.documentElement.style;
    const now = async (values: object) => {
      Object.assign(area, values);
      await act(async () => void area.dispatchEvent(new Event("resize")));
      return [css.getPropertyValue("--visible-height"), css.getPropertyValue("--visible-top")];
    };
    expect(await now({ height: 340, offsetTop: 60 })).toEqual(["340px", "60px"]);
    expect(await now({ height: 320, offsetTop: 100, scale: 2 })).toEqual(["640px", "0px"]);
  });
});
