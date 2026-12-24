// VSK-52: the phone layout applies under one condition, in the styles and the code.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PHONE_QUERY } from "@/lib/phone";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const conditions = [...css.matchAll(/@media ([^{]+?)\s*\{/g)].map((m) => m[1]);

it("uses the same condition in globals.css and lib/phone.ts", () => {
  expect(conditions[0]).toBe(PHONE_QUERY);
});

it("has one block for phones and one for the part that is only for sideways", () => {
  // The second is part of the first, so it never applies outside the phone layout.
  expect(conditions).toEqual([PHONE_QUERY, PHONE_QUERY.split(", ")[1]]);
});
