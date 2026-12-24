// @vitest-environment jsdom
// VSK-5: the theme choice in Settings, and label colours handed to the theme.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DialogProvider } from "@/components/Dialogs";
import ThemeSettings from "@/components/ThemeSettings";
import ThemeSync from "@/components/ThemeSync";
import { labelStyle } from "@/lib/labelStyle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let box: HTMLElement;
let answers: ((ok: boolean) => void)[];
let sent: string[];

const shown = () => document.documentElement.dataset.theme;
const radio = (theme: string) => box.querySelector<HTMLInputElement>(`input[value="${theme}"]`)!;
const choose = (theme: string) => act(async () => radio(theme).click());
const pageshow = (persisted: boolean) =>
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
const answer = (ok: boolean) => act(async () => answers.shift()!(ok));

beforeEach(async () => {
  answers = [];
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).theme);
      return new Promise((resolve) => answers.push((ok) => resolve({ ok })));
    })
  );
  document.documentElement.dataset.theme = "dark";
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () =>
    root.render(
      createElement(DialogProvider, null, createElement(ThemeSettings, { initialTheme: "dark" }))
    )
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

describe("ThemeSettings", () => {
  it("shows the stored theme as chosen, in a named group", () => {
    expect(radio("dark").checked).toBe(true);
    expect(radio("drafting-table").checked).toBe(false);
    expect(box.querySelector("fieldset > legend")!.textContent).toBe("Theme");
  });

  it("applies a choice before the server has answered", async () => {
    await choose("drafting-table");
    expect(shown()).toBe("drafting-table");
    expect(radio("drafting-table").checked).toBe(true);
    await answer(true);
    expect(shown()).toBe("drafting-table");
    expect(document.querySelector(".dialog-title")).toBeNull();
  });

  it("goes back to the stored theme and says so when saving fails", async () => {
    await choose("drafting-table");
    await answer(false);
    expect(shown()).toBe("dark");
    expect(radio("dark").checked).toBe(true);
    expect(document.querySelector(".dialog-title")!.textContent).toBe("Couldn't save theme");
  });

  it("saves quick changes one by one, so the last choice is kept", async () => {
    await choose("drafting-table");
    await choose("dark");
    expect(sent).toEqual(["drafting-table"]);
    await answer(true);
    expect(sent).toEqual(["drafting-table", "dark"]);
    expect(shown()).toBe("dark");
    await answer(true);
    expect(shown()).toBe("dark");
  });

  it("goes back to the last choice that was saved, not to the first one", async () => {
    await choose("drafting-table");
    await answer(true);
    await choose("dark");
    await answer(false);
    expect(shown()).toBe("drafting-table");
  });
});

describe("ThemeSettings, unusual order", () => {
  it("ends on the theme that is stored when an earlier quick choice fails", async () => {
    await choose("drafting-table");
    await choose("dark");
    await choose("drafting-table");
    await answer(false);
    expect(shown()).toBe("drafting-table");
    expect(document.querySelector(".dialog-title")).toBeNull();
    await answer(true);
    await answer(true);
    expect(sent).toEqual(["drafting-table", "dark", "drafting-table"]);
    expect(shown()).toBe("drafting-table");
    expect(radio("drafting-table").checked).toBe(true);
  });

  it("shows the stored choice when Back restores an old Settings page", async () => {
    document.cookie = "vsk_theme=drafting-table";
    await act(async () => pageshow(true));
    expect(radio("drafting-table").checked).toBe(true);
    // The restored theme is also what a failed save goes back to.
    await choose("dark");
    await answer(false);
    expect(shown()).toBe("drafting-table");
    document.cookie = "vsk_theme=; Max-Age=0";
  });
});

describe("ThemeSync", () => {
  it("updates a page restored by Back, and leaves a fresh page alone", async () => {
    await act(async () => root.render(createElement(ThemeSync)));
    document.cookie = "vsk_theme=drafting-table";
    pageshow(false);
    expect(shown()).toBe("dark");
    pageshow(true);
    expect(shown()).toBe("drafting-table");
    document.cookie = "vsk_theme=; Max-Age=0";
  });
});

it("hands a label's colour to the stylesheet", async () => {
  await act(async () =>
    root.render(createElement("span", { className: "chip", style: labelStyle("#ffff00") }))
  );
  const chip = box.querySelector<HTMLElement>(".chip")!;
  expect(chip.style.getPropertyValue("--label")).toBe("#ffff00");
  expect(chip.style.backgroundColor).toBe("");
});
