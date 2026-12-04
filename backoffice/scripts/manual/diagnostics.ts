/**
 * Error collection for the manual build: every problem is recorded with its
 * file and line so that one run reports all of them, not just the first.
 * @module
 */

/** One build error. */
export interface Diagnostic {
  /** File the problem is in, relative to the manual folder. */
  readonly file: string;
  /** 1-based line number. */
  readonly line: number;
  readonly message: string;
}

/** Collector of {@link Diagnostic}s. */
export class Diagnostics {
  readonly items: Diagnostic[] = [];

  /**
   * Records an error.
   *
   * @param file File name, relative to the manual folder.
   * @param line 1-based line number.
   * @param message What is wrong and how to fix it.
   */
  report(file: string, line: number, message: string): void {
    this.items.push({ file, line, message });
  }

  /** True when at least one error was recorded. */
  get failed(): boolean {
    return this.items.length > 0;
  }

  /**
   * Formats the errors as `file:line: message` lines, sorted by file and line
   * (stable for equal positions).
   *
   * @returns One line per error.
   */
  format(): string[] {
    return this.items
      .map((item, index) => ({ item, index }))
      .sort(
        (a, b) =>
          compare(a.item.file, b.item.file) || a.item.line - b.item.line || a.index - b.index,
      )
      .map(({ item }) => `${item.file}:${item.line}: ${item.message}`);
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
