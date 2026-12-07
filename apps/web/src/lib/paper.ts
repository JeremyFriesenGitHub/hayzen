import type { NotebookPaper } from "@hayzen/contracts";
import type { CSSProperties } from "react";

/** Notebook pages are US Letter portrait, so ink lines up the same on every screen. */
export const NOTEBOOK_ASPECT = 11 / 8.5;

export const PAPER_LABEL: Readonly<Record<NotebookPaper, string>> = {
  blank: "Blank",
  lined: "Lined",
  grid: "Grid",
  dotted: "Dotted",
};

const RULE = "rgba(70, 105, 160, 0.22)";

/** Paper pattern scaled to the page width, so ruling sits under the same ink at any zoom. */
export function paperBackground(paper: NotebookPaper, width: number): CSSProperties {
  const step = Math.max(4, width * 0.034);
  switch (paper) {
    case "blank":
      return {};
    case "lined":
      return {
        backgroundImage: `linear-gradient(to bottom, transparent ${step - 1}px, ${RULE} ${step - 1}px)`,
        backgroundSize: `100% ${step}px`,
      };
    case "grid":
      return {
        backgroundImage: `linear-gradient(to bottom, transparent ${step - 1}px, ${RULE} ${step - 1}px), linear-gradient(to right, transparent ${step - 1}px, ${RULE} ${step - 1}px)`,
        backgroundSize: `${step}px ${step}px`,
      };
    case "dotted": {
      const r = Math.max(0.8, width * 0.0016);
      return {
        backgroundImage: `radial-gradient(circle, rgba(70, 105, 160, 0.45) ${r}px, transparent ${r + 0.6}px)`,
        backgroundSize: `${step}px ${step}px`,
      };
    }
  }
}
