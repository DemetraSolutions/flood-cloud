import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { StatsExportApi } from '../stats-export-api';
import { StatsFormat } from '../stats-format';
import { AdvancedItems } from './advanced-items';
import { ReportItem } from './advanced-report-views';

const sales: ReportItem = {
  id: 'sales',
  columns: ['revenue'],
  rows: [{ key: null, label: null, values: { revenue: 5 } }],
};

function setup(inputs: { subject?: string | null; period?: { from: string; to: string } | null }) {
  const saveText = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: StatsExportApi, useValue: { saveText } },
      {
        provide: StatsFormat,
        useValue: {
          dimension: () => '',
          money: (value: number) => `€${value}`,
          quantity: (value: number) => `#${value}`,
          range: (range: { from: string; to: string }) => `${range.from}..${range.to}`,
          decimalSeparator: () => ',',
        },
      },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(AdvancedItems);
  fixture.componentRef.setInput('items', [sales]);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  return { fixture, saveText, root: fixture.nativeElement as HTMLElement };
}

const exportButton = (root: HTMLElement) =>
  [...root.querySelectorAll('button')].find((button) =>
    button.textContent!.includes('EXPORT_CSV'),
  )!;

describe('AdvancedItems', () => {
  it('has no line under the title without a subject and a period, and a CSV without them', () => {
    const { fixture, saveText, root } = setup({});
    expect(root.querySelector('.subtitle')).toBeNull();
    exportButton(root).click();
    fixture.detectChanges();
    const [text, , name] = saveText.mock.calls[0]!;
    expect(name).toBe('stats-advanced-item-sales.csv');
    expect(text).not.toContain('STATS.CARD.CSV_PERIOD');
    expect(text).not.toContain('STATS.ADVANCED.SUBJECT');
  });

  it('writes the subject and the days under the title and in the CSV', () => {
    const { saveText, root } = setup({
      subject: 'Bar Roma',
      period: { from: '2026-11-01', to: '2026-11-30' },
    });
    expect(root.querySelector('.subtitle')!.textContent).toBe('Bar Roma · 2026-11-01..2026-11-30');
    exportButton(root).click();
    const [text] = saveText.mock.calls[0]!;
    expect(text).toContain('"STATS.CARD.CSV_PERIOD";"2026-11-01..2026-11-30"');
    expect(text).toContain('"STATS.ADVANCED.SUBJECT";"Bar Roma"');
    expect(text).toContain('"STATS.ADVANCED.MEASURE.revenue";"€5"');
  });

  it('writes the subject alone, or the days alone, under the title', () => {
    expect(setup({ subject: 'Bar Roma' }).root.querySelector('.subtitle')!.textContent).toBe(
      'Bar Roma',
    );
    TestBed.resetTestingModule();
    expect(
      setup({ period: { from: '2026-11-01', to: '2026-11-01' } }).root.querySelector('.subtitle')!
        .textContent,
    ).toBe('2026-11-01..2026-11-01');
  });
});
