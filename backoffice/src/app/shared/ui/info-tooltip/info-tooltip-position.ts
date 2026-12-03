/**
 * Position of a panel anchored to a trigger element.
 *
 * This is a pure function, not a method of the component: positioning is the part that is easiest
 * to get wrong and hardest to check through the DOM (in a test environment every measured
 * rectangle is zero). With only the arithmetic isolated here (trigger rectangle, panel size and
 * window in, coordinates out) every scenario is a direct test case and the component is left with
 * the measuring only.
 *
 * All measures are CSS pixels in the coordinates of the WINDOW (those of
 * `getBoundingClientRect`), because the panel is `position: fixed`: the scroll of the page never
 * enters the result.
 *
 * Invariant: never outside the window. Whatever branch is chosen, the panel fits in the window.
 * The panel is never "hooked" to the trigger with a height cut to the room left: when neither
 * below nor above has room for the natural content, the panel detaches from the trigger and
 * becomes the "window-top" panel ({@link TooltipPlacement}), which uses almost the whole height
 * instead of overflowing.
 */

/** Minimum margin between the panel and the edge of the window. */
export const TOOLTIP_VIEWPORT_MARGIN = 16;

/** Distance between the panel and the trigger. */
export const TOOLTIP_ANCHOR_GAP = 8;

/** Maximum width of the panel on wide screens (about 60-70 characters per line). */
export const TOOLTIP_MAX_WIDTH = 420;

/**
 * Natural height assumed until the panel has been measured: a panel not measured yet reports a
 * height of 0, which would make any room, even one pixel, look enough and the choice always
 * "below".
 */
export const TOOLTIP_MIN_HEIGHT = 160;

/**
 * Window width up to which the panel becomes a full-width SHEET anchored to the bottom (the
 * width of a phone in portrait), where an anchored box would have no room below or beside it.
 */
export const TOOLTIP_SHEET_MAX_VIEWPORT_WIDTH = 640;

/** Share of the window height the sheet takes at most. */
export const TOOLTIP_SHEET_HEIGHT_RATIO = 0.8;

/**
 * Where the panel goes relative to its trigger.
 *
 * - `bottom` / `top`: anchored to the trigger, which has room for the whole natural height.
 * - `window-top`: neither side has room; the panel detaches from the trigger and anchors to the
 *   top of the window, using almost its whole height, still aligned horizontally with the trigger.
 * - `sheet`: phone width, a full-width sheet anchored to the bottom.
 */
export type TooltipPlacement = 'bottom' | 'top' | 'window-top' | 'sheet';

/** Rectangle of the trigger in window coordinates. */
export interface TooltipAnchorRect {
  /** Distance between the top edge of the window and the one of the trigger. */
  top: number;
  /** Distance between the left edge of the window and the one of the trigger. */
  left: number;
  /** Width of the trigger. */
  width: number;
  /** Height of the trigger. */
  height: number;
}

/** A width and a height, used for the panel and for the window. */
export interface TooltipSize {
  /** Width in CSS pixels. */
  width: number;
  /** Height in CSS pixels. */
  height: number;
}

/** Geometry to apply to the panel. */
export interface TooltipPosition {
  /** The placement chosen, also exposed as a class for the animations. */
  placement: TooltipPlacement;
  /** Vertical coordinate of the panel. */
  top: number;
  /** Horizontal coordinate of the panel. */
  left: number;
  /** Width imposed on the panel, or `null` to let it decide within `maxWidth` (only the sheet imposes one). */
  width: number | null;
  /** Maximum width allowed. */
  maxWidth: number;
  /** Maximum height allowed: the content scrolls beyond it. */
  maxHeight: number;
}

/**
 * Brings a value into a range.
 *
 * @param value Value to limit.
 * @param min Lower bound.
 * @param max Upper bound; when smaller than `min` the `min` wins (on a window smaller than the
 *   panel the range is inverted and the edge to respect is the top left one).
 * @returns The limited value.
 */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

/**
 * Maximum height the SHEET can use: never below the readable minimum, never above the room
 * between the two margins of the window.
 *
 * @param available Room that would be used.
 * @param viewportHeight Height of the window.
 * @returns The height to impose on the sheet.
 */
function usableHeight(available: number, viewportHeight: number): number {
  const hardLimit = Math.max(viewportHeight - TOOLTIP_VIEWPORT_MARGIN * 2, 0);
  return Math.max(Math.min(available, hardLimit), Math.min(TOOLTIP_MIN_HEIGHT, hardLimit));
}

/**
 * Builds the full-width sheet anchored to the bottom, used on a phone-wide window: the panel
 * stops following the trigger and leans on the window itself.
 *
 * @param viewport Size of the window.
 * @param panel Natural size of the panel.
 * @param margin Minimum margin from the edge of the window.
 * @returns The position of the sheet.
 */
function buildSheetPosition(
  viewport: TooltipSize,
  panel: TooltipSize,
  margin: number,
): TooltipPosition {
  const sheetWidth = Math.max(viewport.width - margin * 2, 0);
  const sheetMaxHeight = usableHeight(
    viewport.height * TOOLTIP_SHEET_HEIGHT_RATIO,
    viewport.height,
  );
  const sheetHeight = Math.min(panel.height > 0 ? panel.height : sheetMaxHeight, sheetMaxHeight);

  return {
    placement: 'sheet',
    top: Math.max(margin, viewport.height - sheetHeight - margin),
    left: margin,
    width: sheetWidth,
    maxWidth: sheetWidth,
    maxHeight: sheetMaxHeight,
  };
}

/**
 * Builds the panel anchored to the top of the window, for when neither below nor above the
 * trigger has room for the natural content. Staying hooked to the trigger with the height cut to
 * the room left would push the panel past the edge of the window; here it detaches vertically and
 * takes the window from the top margin to the bottom one, the excess content scrolling inside. It
 * stays aligned horizontally with the trigger, which keeps it readable as the panel of THAT trigger.
 *
 * @param viewport Size of the window.
 * @param left Horizontal coordinate already computed (centred on the trigger and clamped).
 * @param maxWidth Maximum width already decided.
 * @param margin Minimum margin from the edge of the window.
 * @returns The position of the panel.
 */
function buildWindowTopPosition(
  viewport: TooltipSize,
  left: number,
  maxWidth: number,
  margin: number,
): TooltipPosition {
  return {
    placement: 'window-top',
    top: margin,
    left,
    width: null,
    maxWidth,
    maxHeight: Math.max(viewport.height - margin * 2, 0),
  };
}

/**
 * Whether a placement still has room to stay where it is, that is whether its side still holds
 * the whole NATURAL height of the panel (a side that offers more than the minimum height but
 * less than the natural one is not valid any more: the panel would have to scroll). `window-top`
 * is never kept: it is always evaluated again, because the condition that picks it can improve
 * on its own after a resize or a scroll.
 *
 * @param placement Placement to check.
 * @param spaceBelow Free room below the trigger.
 * @param spaceAbove Free room above the trigger.
 * @param height Natural height of the panel.
 * @returns True when the placement is still usable without shrinking.
 */
function isPlacementStillValid(
  placement: TooltipPlacement,
  spaceBelow: number,
  spaceAbove: number,
  height: number,
): boolean {
  switch (placement) {
    case 'bottom':
      return spaceBelow >= height;
    case 'top':
      return spaceAbove >= height;
    default:
      return false;
  }
}

/**
 * Computes the position of the panel. Order of preference: below the trigger if the whole panel
 * fits, else above, else anchored to the top of the window. The panel always stays inside the
 * window, margins included.
 *
 * With `previousPlacement` (the side chosen last time) the function CONFIRMS it when it still
 * holds the whole content, instead of evaluating the order again (hysteresis): a recomputation
 * caused by a resize or an external scroll must not make the panel jump from one side to the
 * other when the current one is still fine. The hysteresis never forces a placement that does
 * not hold the content any more. The caller must call it only for events that need a new
 * computation (opening, resize, scroll OUTSIDE the panel) and pass in `panel` the NATURAL height
 * (see `measureNaturalPanelHeight`), or the input would change at every call.
 *
 * @param anchor Rectangle of the trigger.
 * @param panel Natural size of the panel, measured after drawing it; a height of 0 is treated as
 *   {@link TOOLTIP_MIN_HEIGHT}.
 * @param viewport Size of the window.
 * @param previousPlacement Side chosen last time, `null` at the first opening.
 * @returns The coordinates and limits to apply to the panel.
 */
export function computeTooltipPosition(
  anchor: TooltipAnchorRect,
  panel: TooltipSize,
  viewport: TooltipSize,
  previousPlacement: TooltipPlacement | null = null,
): TooltipPosition {
  const margin = TOOLTIP_VIEWPORT_MARGIN;
  const gap = TOOLTIP_ANCHOR_GAP;
  const maxWidth = Math.min(TOOLTIP_MAX_WIDTH, Math.max(viewport.width - margin * 2, 0));

  if (viewport.width <= TOOLTIP_SHEET_MAX_VIEWPORT_WIDTH) {
    return buildSheetPosition(viewport, panel, margin);
  }

  const width = Math.min(panel.width > 0 ? panel.width : maxWidth, maxWidth);
  const height = panel.height > 0 ? panel.height : TOOLTIP_MIN_HEIGHT;

  const anchorBottom = anchor.top + anchor.height;
  const spaceBelow = viewport.height - anchorBottom - gap - margin;
  const spaceAbove = anchor.top - gap - margin;

  let placement: TooltipPlacement;
  if (
    previousPlacement !== null &&
    isPlacementStillValid(previousPlacement, spaceBelow, spaceAbove, height)
  ) {
    placement = previousPlacement;
  } else if (spaceBelow >= height) {
    placement = 'bottom';
  } else if (spaceAbove >= height) {
    placement = 'top';
  } else {
    placement = 'window-top';
  }

  // Horizontal placement, common to every branch: centred on the trigger, clamped to the window.
  const centeredLeft = anchor.left + anchor.width / 2 - width / 2;
  const left = clamp(centeredLeft, margin, viewport.width - width - margin);

  if (placement === 'window-top') {
    return buildWindowTopPosition(viewport, left, maxWidth, margin);
  }

  if (placement === 'bottom') {
    return { placement, top: anchorBottom + gap, left, width: null, maxWidth, maxHeight: height };
  }

  return {
    placement: 'top',
    // The branch that picks "top" guarantees spaceAbove >= height, so `top` cannot fall under
    // the margin; the clamp is only a safety net.
    top: Math.max(margin, anchor.top - gap - height),
    left,
    width: null,
    maxWidth,
    maxHeight: height,
  };
}
