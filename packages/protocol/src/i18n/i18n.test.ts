import assert from "node:assert/strict";
import { test } from "node:test";
import { ERROR_CODES } from "../errors.ts";
import { CATALOG, detectLang, formatError, formatList, plural, withLangParam } from "./index.ts";

test("both EN and FR catalogs cover every ErrorCode", () => {
  for (const lang of ["en", "fr"] as const) {
    for (const code of ERROR_CODES) {
      assert.ok(code in CATALOG[lang].errors, `Missing ${lang} translation for ${code}`);
      const rendered = formatError(lang, code, { min: 2, max: 6, field: "name", options: "a, b", turn: 1, phase: "move", count: 3, message: "boom" });
      assert.ok(rendered.length > 0, `Empty ${lang} error for ${code}`);
    }
  }
});

test("events and phase errors read well in EN and FR", () => {
  const [en, fr] = [CATALOG.en, CATALOG.fr];
  const path = [{ r: 0, c: 0 }, { r: 1, c: 0 }];
  assert.equal(en.events.moved("Ana", path), "Ana moves A1 → A2.");
  assert.equal(fr.events.moved("Ana", path), "Ana se déplace A1 → A2.");
  assert.equal(en.events.moved("Ana", path.slice(0, 1)), "Ana stays on A1.");
  assert.equal(fr.events.walled("Ana", { axis: "v", r: 0, c: 0 }), "Ana place un mur A1|B1.");
  assert.equal(formatError("en", "wrongPhase", { phase: "wall" }), "You cannot do this in the Wall phase.");
  assert.equal(formatError("fr", "wrongPhase"), "Action impossible maintenant.");
  assert.equal(en.screen.addBot("greedy"), "+ Bot (Greedy)");
  assert.equal(en.rules.sections.length, fr.rules.sections.length);
  for (const catalog of [en, fr]) {
    assert.ok(catalog.rules.open && catalog.rules.title && catalog.rules.close && catalog.rules.intro);
    for (const section of catalog.rules.sections) {
      assert.ok(section.heading && section.points.length > 0);
      for (const point of section.points) assert.ok(point.length > 0);
    }
  }
});

test("detectLang respects priority: saved > ?lang= > navigator language", () => {
  assert.equal(detectLang({ saved: "fr", search: "?lang=en", language: "en-US" }), "fr");
  assert.equal(detectLang({ search: "?lang=fr", language: "en-US" }), "fr");
  assert.equal(detectLang({ search: "?lang=de", languages: ["fr-FR", "en-US"] }), "fr");
  assert.equal(detectLang({ search: "", languages: ["en-GB"] }), "en");
});

test("helpers format URLs, lists, and plurals", () => {
  assert.equal(withLangParam("http://localhost:3000/phone/?code=ABCD", "fr"), "http://localhost:3000/phone/?code=ABCD&lang=fr");
  assert.match(formatList(["Ana", "Ben"], "en"), /Ana.*Ben/);
  assert.equal(plural(0, "point", "points", "fr"), "point");
  assert.equal(plural(0, "point", "points", "en"), "points");
});
