import { backend } from '../../../../testing/api';
import {
  cardCsvButton,
  csvSaver,
  openStatsPage as open,
  STATS_GROUP,
  statsAnswer,
  statsResult,
} from '../../../../testing/stats';

const BASE = `/groups/${STATS_GROUP}/stats/payments?tab=terminals`;
const BOM = '﻿';

describe('the CSV of the simulator of the commissions', () => {
  afterEach(() => backend().verify());

  const TERMINALS = statsAnswer({
    terminals: statsResult(
      [
        { posTerminal: 't1', posTerminalLabel: 'Dojo banco', salesCount: 3, electronic: 200 },
        { posTerminal: null, salesCount: 50, electronic: 100.1 },
      ],
      { salesCount: 53, electronic: 300.1 },
    ),
    placeTerminal: statsResult([]),
  });

  async function simulator() {
    const saver = csvSaver();
    const page = await open(BASE, [saver.provider]);
    await page.answer(TERMINALS);
    const card = page.root.querySelector('fc-stats-commission-simulator')!;
    const field = card.querySelector<HTMLInputElement>('input')!;
    return {
      ...page,
      saver,
      button: () => cardCsvButton(card),
      async type(text: string) {
        field.value = text;
        field.dispatchEvent(new Event('input'));
        await page.settle();
      },
    };
  }

  it('has no button until a valid percentage is typed', async () => {
    const { button, type } = await simulator();
    expect(button()).toBeNull();
    await type('abc');
    expect(button()).toBeNull();
    await type('1,5');
    expect(button()).not.toBeNull();
    await type('');
    expect(button()).toBeNull();
  });

  it('saves the estimated table with the percentage typed as a line of the file only', async () => {
    const { button, type, saver, settle } = await simulator();
    await type('1,5');
    button()!.click();
    await settle();
    const file = saver.saved();
    expect(file.type).toBe('text/csv;charset=utf-8');
    expect(file.name).toBe('stats-section-commission-simulator-2026-11-01_2026-11-30.csv');
    expect(file.lines).toEqual([
      `${BOM}"STATS.SECTION.COMMISSION_SIMULATOR"`,
      '"STATS.CARD.CSV_PERIOD";"STATS.COMPARISON.RANGE {""from"":""01/11"",""to"":""30/11""}"',
      '"STATS.COMMISSION.FIELD";"1,50"',
      '',
      '"STATS.SECTION.COMMISSION_SIMULATOR"',
      '"STATS.COLUMN.posTerminal";"STATS.COMMISSION.TURNOVER";"STATS.COMMISSION.COMMISSION";"STATS.COMMISSION.NET"',
      '"Dojo banco";200,00;3,00;197,00',
      '"STATS.POS_TERMINAL.NONE";100,10;1,50;98,60',
      '"STATS.TOTAL";300,10;4,50;295,60',
      '',
    ]);
  });
});
