import type { Modifier } from "@dnd-kit/core";

/** Keeps dragged rows on the vertical axis (the list never scrolls sideways). */
export const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 });
