/**
 * Data masks and mask penalty rules of the QR Code (ISO/IEC 18004, section 7.8): the encoder
 * tries the eight masks and keeps the one with the lowest penalty.
 */

/** A square matrix of modules, row first; `true` is a dark module. */
export type ModuleGrid = readonly (readonly boolean[])[];

/** Number of data masks. */
export const MASK_COUNT = 8;

/**
 * Whether a data mask inverts a module.
 *
 * @param mask - Mask number from 0 to 7.
 * @param row - Row of the module, from the top.
 * @param column - Column of the module, from the left.
 * @returns `true` when the module has to be inverted.
 */
export function isMasked(mask: number, row: number, column: number): boolean {
  switch (mask) {
    case 0:
      return (row + column) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return column % 3 === 0;
    case 3:
      return (row + column) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0;
    case 5:
      return ((row * column) % 2) + ((row * column) % 3) === 0;
    case 6:
      return (((row * column) % 2) + ((row * column) % 3)) % 2 === 0;
    default:
      return (((row + column) % 2) + ((row * column) % 3)) % 2 === 0;
  }
}

/** Dark-light-dark-dark-dark-light-dark: the 1:1:3:1:1 pattern of the finder squares. */
const FINDER_LIKE = [true, false, true, true, true, false, true];
/** Light modules needed before or after the pattern. */
const FINDER_MARGIN = 4;

/**
 * Penalty rule 1 on one row or column: 3 points for a run of five equal modules, plus 1 for each
 * further module of the run.
 *
 * @param line - The modules of a row or column.
 * @returns The penalty of the line.
 */
export function runPenalty(line: readonly boolean[]): number {
  let penalty = 0;
  let length = 1;
  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && line[i] === line[i - 1]) {
      length++;
    } else {
      if (length >= 5) {
        penalty += 3 + (length - 5);
      }
      length = 1;
    }
  }
  return penalty;
}

/**
 * Penalty rule 3 on one row or column: 40 points for each 1:1:3:1:1 pattern that has four light
 * modules right before it or right after it, inside the symbol (a pattern counts once, even
 * with light modules on both sides).
 *
 * @param line - The modules of a row or column.
 * @returns The penalty of the line.
 */
export function finderLikePenalty(line: readonly boolean[]): number {
  const lightRun = (from: number) =>
    from >= 0 &&
    from + FINDER_MARGIN <= line.length &&
    line.slice(from, from + FINDER_MARGIN).every((dark) => !dark);
  let penalty = 0;
  for (let start = 0; start + FINDER_LIKE.length <= line.length; start++) {
    if (
      FINDER_LIKE.every((dark, i) => line[start + i] === dark) &&
      (lightRun(start - FINDER_MARGIN) || lightRun(start + FINDER_LIKE.length))
    ) {
      penalty += 40;
    }
  }
  return penalty;
}

/**
 * Penalty rule 2: 3 points for each 2 x 2 block of equal modules (overlapping blocks count).
 *
 * @param grid - The symbol.
 * @returns The penalty of the blocks.
 */
export function blockPenalty(grid: ModuleGrid): number {
  let penalty = 0;
  for (let row = 0; row + 1 < grid.length; row++) {
    for (let column = 0; column + 1 < grid.length; column++) {
      const color = grid[row][column];
      if (
        grid[row][column + 1] === color &&
        grid[row + 1][column] === color &&
        grid[row + 1][column + 1] === color
      ) {
        penalty += 3;
      }
    }
  }
  return penalty;
}

/**
 * Penalty rule 4: 10 points for each full 5% step the share of dark modules is away from 50%.
 *
 * @param grid - The symbol.
 * @returns The penalty of the dark proportion.
 */
export function balancePenalty(grid: ModuleGrid): number {
  const total = grid.length * grid.length;
  const dark = grid.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  return 10 * Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
}

/**
 * Total penalty of a masked symbol: the four ISO/IEC 18004 rules added up.
 *
 * @param grid - The symbol, format information included.
 * @returns The penalty score (lower is better).
 */
export function maskPenalty(grid: ModuleGrid): number {
  const columns = grid.map((_, column) => grid.map((row) => row[column]));
  let penalty = blockPenalty(grid) + balancePenalty(grid);
  for (const line of [...grid, ...columns]) {
    penalty += runPenalty(line) + finderLikePenalty(line);
  }
  return penalty;
}
