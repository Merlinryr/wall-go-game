import type { Lang, Messages } from "@wallgo/protocol";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

export function rulesModal() {
  const title = el("h1", { id: "rules-title" });
  const intro = el("p", { class: "rules-intro" });
  const body = el("div", { class: "rules-grid" });
  const closeBtn = button("", "rules-close", () => dialog.close());
  const openBtn = button("", "rules-btn", () => dialog.showModal());
  const dialog = el("dialog", {
    class: "panel rules-dialog",
    "data-testid": "rules-modal",
    "aria-labelledby": "rules-title",
    click(event) {
      if (event.target !== dialog) return;
      const { clientX: x, clientY: y } = event as MouseEvent;
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      if (x < left || x > right || y < top || y > bottom) dialog.close();
    },
  }, [
    el("div", { class: "rules-page" }, [
      el("div", { class: "rules-head" }, [title, closeBtn]),
      intro,
      body,
    ]),
  ]);

  let renderedLang: Lang | undefined;
  return {
    openBtn,
    dialog,
    update(lang: Lang, t: Messages) {
      openBtn.textContent = t.rules.open;
      title.textContent = t.rules.title;
      closeBtn.textContent = t.rules.close;
      closeBtn.setAttribute("aria-label", t.rules.close);
      dialog.setAttribute("aria-label", t.rules.title);
      if (renderedLang === lang) return;
      renderedLang = lang;
      intro.textContent = t.rules.intro;
      body.replaceChildren(...t.rules.sections.map(({ heading, points }) =>
        el("section", { class: "rules-section" }, [
          el("h2", {}, heading),
          el("ul", {}, points.map((point) => el("li", {}, point))),
        ])));
    },
  };
}
