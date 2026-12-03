/**
 * Measures the natural height of an anchored panel, ignoring a `max-height` applied by a previous
 * positioning.
 *
 * Anchored panels (the info panel) are drawn with `position: fixed` and receive an inline
 * `max-height` that depends on the room available on the chosen side of their trigger; content
 * that does not fit scrolls inside them. When the side has to be decided again (window resize,
 * scroll outside the panel) `offsetHeight` no longer tells how tall the content is but how much it
 * was already narrowed the last time: reusing it for the same decision can make the choice flip
 * from one side to the other. Removing the constraint for an instant before reading `offsetHeight`
 * gives the real size again; the constraint is restored in the same synchronous run, so no frame
 * is ever painted with the panel stretched to its full height.
 *
 * @param panel Panel element, already in the document.
 * @returns The natural height in CSS pixels.
 */
export function measureNaturalPanelHeight(panel: HTMLElement): number {
  const previousMaxHeight = panel.style.maxHeight;
  panel.style.maxHeight = 'none';
  const height = panel.offsetHeight;
  panel.style.maxHeight = previousMaxHeight;
  return height;
}
