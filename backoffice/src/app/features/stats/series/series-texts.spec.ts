import { readFileSync } from 'node:fs';
import { flattenDictionary } from '../../../core/i18n/dictionary';
import { CHANNELS_VIEW } from '../channels/channels-views';
import { PAYMENTS_VIEWS } from '../payments/payments-views';
import { SALES_VIEWS } from '../sales/sales-views';

const dictionary = flattenDictionary(
  JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')),
);

describe('the texts of the mix over time, the calendar and the computed columns', () => {
  const views = [...Object.values(PAYMENTS_VIEWS), ...Object.values(SALES_VIEWS), CHANNELS_VIEW];

  it('has the title and the note of every new block, and the label of its columns', () => {
    const keys = views.flatMap((view) =>
      view.sections.flatMap((section) =>
        section.kind === 'shareSeries' || section.kind === 'dayCalendar'
          ? [section.title, section.note]
          : [],
      ),
    );
    expect(keys).toHaveLength(8);
    for (const key of [
      ...keys,
      'STATS.SECTION.DISCOUNTS_BY_OPERATOR',
      'STATS.COLUMN.averageElectronic',
      'STATS.COLUMN.discountRate',
      'STATS.SERIES.MOVING_AVERAGE',
      'STATS.SERIES.CUT',
    ]) {
      expect(dictionary.get(key), key).toEqual(expect.any(String));
    }
  });

  it('has the placeholder of the moving average', () => {
    expect(dictionary.get('STATS.SERIES.MOVING_AVERAGE')).toContain('{days}');
  });
});
