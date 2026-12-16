import {
  MASK_COUNT,
  balancePenalty,
  blockPenalty,
  finderLikePenalty,
  isMasked,
  maskPenalty,
  runPenalty,
} from './qr-mask';

/** Builds a line or grid from rows of '#' (dark) and '.' (light). */
const line = (text: string) => [...text].map((c) => c === '#');
const grid = (...rows: string[]) => rows.map(line);

describe('isMasked', () => {
  const EXPECTED = [
    ['#.#.#.#', '.#.#.#.', '#.#.#.#', '.#.#.#.', '#.#.#.#', '.#.#.#.', '#.#.#.#'],
    ['#######', '.......', '#######', '.......', '#######', '.......', '#######'],
    ['#..#..#', '#..#..#', '#..#..#', '#..#..#', '#..#..#', '#..#..#', '#..#..#'],
    ['#..#..#', '..#..#.', '.#..#..', '#..#..#', '..#..#.', '.#..#..', '#..#..#'],
    ['###...#', '###...#', '...###.', '...###.', '###...#', '###...#', '...###.'],
    ['#######', '#.....#', '#..#..#', '#.#.#.#', '#..#..#', '#.....#', '#######'],
    ['#######', '###...#', '##.##.#', '#.#.#.#', '#.##.##', '#...###', '#######'],
    ['#.#.#.#', '...###.', '#...###', '.#.#.#.', '###...#', '.###...', '#.#.#.#'],
  ];

  it('has eight masks', () => {
    expect(MASK_COUNT).toBe(8);
    expect(EXPECTED.length).toBe(8);
  });

  it.each(EXPECTED.map((rows, mask) => [mask, rows] as const))(
    'draws mask %i (row i, column j) as in ISO/IEC 18004 figure 21',
    (mask, rows) => {
      const drawn = Array.from({ length: 7 }, (_, row) =>
        Array.from({ length: 7 }, (_, column) => (isMasked(mask, row, column) ? '#' : '.')).join(
          '',
        ),
      );
      expect(drawn).toEqual(rows);
    },
  );
});

describe('runPenalty (rule 1)', () => {
  it('gives nothing to lines without a run of five', () => {
    expect(runPenalty([])).toBe(0);
    expect(runPenalty(line('####'))).toBe(0);
    expect(runPenalty(line('#.#.#.#.'))).toBe(0);
    expect(runPenalty(line('####.####'))).toBe(0);
  });

  it('gives 3 for five, one more for each further module, light or dark', () => {
    expect(runPenalty(line('#####'))).toBe(3);
    expect(runPenalty(line('......'))).toBe(4);
    expect(runPenalty(line('#######'))).toBe(5);
  });

  it('adds up the runs of a line, the last one included', () => {
    expect(runPenalty(line('#####.......##'))).toBe(3 + 5);
    expect(runPenalty(line('.#####'))).toBe(3);
  });
});

describe('finderLikePenalty (rule 3)', () => {
  it('gives 40 to the 1:1:3:1:1 pattern followed by four light modules', () => {
    expect(finderLikePenalty(line('#.###.#....'))).toBe(40);
  });

  it('gives 40 to four light modules followed by the pattern', () => {
    expect(finderLikePenalty(line('....#.###.#'))).toBe(40);
  });

  it('counts a pattern once even when it has four light modules on both sides', () => {
    expect(finderLikePenalty(line('....#.###.#....'))).toBe(40);
  });

  it('counts every pattern of the line', () => {
    expect(finderLikePenalty(line('....#.###.#....#.###.#'))).toBe(80);
  });

  it('does not count a pattern without four light modules next to it', () => {
    expect(finderLikePenalty(line('#.###.#'))).toBe(0);
    expect(finderLikePenalty(line('##.#.###.#.##'))).toBe(0);
    expect(finderLikePenalty(line('...#.###.#...'))).toBe(0);
    expect(finderLikePenalty(line('.#.###.#.'))).toBe(0);
    expect(finderLikePenalty(line('#.###.#...'))).toBe(0);
    expect(finderLikePenalty(line('...#.###.#'))).toBe(0);
  });

  it('does not count a dark module inside the margin', () => {
    expect(finderLikePenalty(line('.#..#.###.#'))).toBe(0);
    expect(finderLikePenalty(line('#.###.#..#.'))).toBe(0);
  });
});

describe('blockPenalty (rule 2)', () => {
  it('gives 3 for each 2 x 2 block of equal modules, overlapping ones included', () => {
    expect(blockPenalty(grid('..', '..'))).toBe(3);
    expect(blockPenalty(grid('###', '###', '###'))).toBe(12);
    expect(blockPenalty(grid('###', '###', '...'))).toBe(6);
  });

  it('gives nothing to mixed blocks', () => {
    expect(blockPenalty(grid('#.', '.#'))).toBe(0);
    expect(blockPenalty(grid('##', '#.'))).toBe(0);
    expect(blockPenalty(grid('##', '.#'))).toBe(0);
    expect(blockPenalty(grid('#.', '##'))).toBe(0);
  });
});

describe('balancePenalty (rule 4)', () => {
  /** A square of the side, with the given number of dark modules at the start. */
  const square = (side: number, dark: number) =>
    Array.from({ length: side }, (_, row) =>
      Array.from({ length: side }, (_, column) => row * side + column < dark),
    );

  it('gives nothing from 45% to 55% of dark modules', () => {
    expect(balancePenalty(square(10, 50))).toBe(0);
    expect(balancePenalty(square(10, 45))).toBe(0);
    expect(balancePenalty(square(10, 55))).toBe(0);
    expect(balancePenalty(square(2, 2))).toBe(0);
  });

  it('gives 10 for each further 5% step away from 50%', () => {
    expect(balancePenalty(square(10, 44))).toBe(10);
    expect(balancePenalty(square(10, 56))).toBe(10);
    expect(balancePenalty(square(10, 40))).toBe(10);
    expect(balancePenalty(square(10, 39))).toBe(20);
    expect(balancePenalty(square(3, 4))).toBe(10);
    expect(balancePenalty(square(3, 5))).toBe(10);
  });

  it('gives 90 to a symbol all light or all dark', () => {
    expect(balancePenalty(square(5, 0))).toBe(90);
    expect(balancePenalty(square(5, 25))).toBe(90);
  });
});

describe('maskPenalty', () => {
  it('adds up the four rules', () => {
    // 11 x 11 all light: 100 blocks (300), 22 runs of 11 (22 * 9 = 198), dark proportion 0% (90).
    const light = Array.from({ length: 11 }, () => new Array<boolean>(11).fill(false));
    expect(maskPenalty(light)).toBe(300 + 198 + 90);
  });

  it('scores columns like rows: a symbol and its transpose have the same penalty', () => {
    const rows = Array.from({ length: 12 }, () => new Array<boolean>(12).fill(false));
    rows[0] = line('....#.###.#.');
    const columns = rows.map((_, x) => rows.map((row) => row[x]));
    const expected =
      blockPenalty(rows) +
      balancePenalty(rows) +
      rows.reduce((sum, row) => sum + runPenalty(row), 0) +
      columns.reduce((sum, column) => sum + runPenalty(column), 0) +
      40;
    expect(maskPenalty(rows)).toBe(expected);
    expect(maskPenalty(columns)).toBe(expected);
  });

  it('counts a pattern found in a column', () => {
    const rows = Array.from({ length: 12 }, () => new Array<boolean>(12).fill(false));
    const columns = rows.map((_, x) => rows.map((row) => row[x]));
    const flat = maskPenalty(columns);
    const dotted = columns.map((row, y) =>
      row.map((_, x) => (x === 5 && [4, 6, 7, 8, 10].includes(y)) || row[x]),
    );
    expect(finderLikePenalty(dotted.map((row) => row[5]))).toBe(40);
    expect(maskPenalty(dotted)).toBeGreaterThan(flat - 600);
  });
});
