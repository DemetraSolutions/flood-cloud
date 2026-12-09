import { Component } from '@angular/core';
import { StatsView } from '../stats-view';
import { StatsViewSpec } from '../stats-spec';

const METHODS = ['cash', 'electronic', 'cheque', 'tickets', 'fidelityCredit', 'unpaid'] as const;

/** What the devices page asks and shows (one request). */
export const DEVICES_VIEW: StatsViewSpec = {
  title: 'STATS.DEVICES.REPORT_TITLE',
  queries: [
    { id: 'devices', measures: ['revenue'], dimensions: ['device'] },
    {
      id: 'placeDevice',
      measures: ['salesCount', ...METHODS, 'refundAmount', 'revenue'],
      dimensions: ['place', 'device'],
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'devices',
      title: 'STATS.SECTION.REVENUE_BY_DEVICE',
      guide: 'devices.revenue',
      query: 'devices',
      columns: ['device', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      table: false,
    },
    {
      kind: 'table',
      id: 'placeDevice',
      title: 'STATS.SECTION.PLACE_DEVICE',
      guide: 'devices.placeDevice',
      note: 'STATS.SECTION.DEVICES_NOTE',
      query: 'placeDevice',
      columns: ['place', 'device', 'salesCount', ...METHODS, 'refundAmount', 'revenue'],
    },
  ],
};

/**
 * The devices page (`stats/devices`): the sold by device (the name it had when the sale was made,
 * so a deleted device stays visible) and, by store and device, the sales, the methods of payment,
 * the refunds and the sold, under the shared filter bar.
 */
@Component({
  selector: 'fc-stats-devices',
  imports: [StatsView],
  template: '<fc-stats-view [view]="view" />',
})
export class Devices {
  protected readonly view = DEVICES_VIEW;
}
