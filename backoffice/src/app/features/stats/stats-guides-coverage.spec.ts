import { ABC_VIEWS, CATEGORIES_VIEWS } from './categories/categories-views';
import { CHANNELS_VIEW } from './channels/channels';
import { CUSTOMERS_VIEWS } from './customers/customers-views';
import { DASHBOARD_VIEWS } from './dashboard/dashboard-views';
import { DEVICES_VIEW } from './devices/devices';
import { OPERATORS_VIEWS } from './operators/operators-views';
import { PAYMENTS_VIEWS } from './payments/payments-views';
import { SALES_VIEWS } from './sales/sales-views';
import { StatsViewSpec } from './stats-spec';
import { TGM_VIEWS } from './tgm/tgm-views';
import { TIME_SLOTS_VIEWS } from './time-slots/time-slots-views';

/** Every view of the statistics pages, by page and tab: a new page or tab is added here. */
const PAGES: Readonly<Record<string, Readonly<Record<string, StatsViewSpec>>>> = {
  dashboard: DASHBOARD_VIEWS,
  sales: SALES_VIEWS,
  payments: PAYMENTS_VIEWS,
  timeSlots: TIME_SLOTS_VIEWS,
  categories: CATEGORIES_VIEWS,
  abc: ABC_VIEWS,
  channels: { channels: CHANNELS_VIEW },
  devices: { devices: DEVICES_VIEW },
  operators: OPERATORS_VIEWS,
  customers: CUSTOMERS_VIEWS,
  tgm: TGM_VIEWS,
};

describe('the guides of the statistics pages', () => {
  it('give every table and chart of every page an info button', () => {
    const missing = Object.entries(PAGES).flatMap(([page, views]) =>
      Object.entries(views).flatMap(([tab, view]) =>
        view.sections
          .filter((section) => !section.guide)
          .map((section) => `${page}/${tab}/${section.id}`),
      ),
    );

    expect(missing).toEqual([]);
  });
});
