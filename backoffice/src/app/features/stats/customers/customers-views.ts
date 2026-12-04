import { StatsViewSpec } from '../stats-spec';

/** The tabs of the customers page, in order. */
export const CUSTOMERS_TABS = ['customers', 'places'] as const;

/** A tab of the customers page. */
export type CustomersTab = (typeof CUSTOMERS_TABS)[number];

const METHODS = ['cash', 'electronic', 'cheque', 'tickets', 'fidelityCredit', 'unpaid'] as const;

const FIGURES = ['salesCount', ...METHODS, 'refundAmount', 'revenue', 'averageTicket'] as const;

const CUSTOMERS: StatsViewSpec = {
  title: 'STATS.CUSTOMERS.REPORT_TITLE.CUSTOMERS',
  queries: [
    // Distinct customers: a count that cannot be summed from the rows, so it has its own query.
    { id: 'distinct', measures: ['customersCount'] },
    {
      id: 'customers',
      measures: [...FIGURES],
      dimensions: ['customer'],
      sort: { measure: 'revenue', direction: 'desc' },
    },
  ],
  sections: [
    {
      kind: 'customerFigures',
      id: 'figures',
      span: 'half',
      title: 'STATS.SECTION.CUSTOMER_FIGURES',
      guide: 'customers.figures',
      query: 'customers',
      distinct: 'distinct',
    },
    {
      kind: 'table',
      id: 'top',
      span: 'half',
      title: 'STATS.SECTION.CUSTOMERS_TOP',
      guide: 'customers.top',
      query: 'customers',
      columns: ['customer', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      table: false,
      ranked: 10,
    },
    {
      kind: 'table',
      id: 'customers',
      title: 'STATS.SECTION.CUSTOMERS',
      guide: 'customers.customers',
      note: 'STATS.SECTION.CUSTOMERS_NOTE',
      query: 'customers',
      columns: ['customer', ...FIGURES, 'revenueShare'],
    },
  ],
};

const PLACES: StatsViewSpec = {
  title: 'STATS.CUSTOMERS.REPORT_TITLE.PLACES',
  queries: [
    {
      id: 'placeCustomers',
      measures: [...FIGURES],
      dimensions: ['customer', 'place'],
      sort: { measure: 'revenue', direction: 'desc' },
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'placeCustomers',
      title: 'STATS.SECTION.CUSTOMER_PLACE',
      guide: 'customers.places',
      note: 'STATS.SECTION.CUSTOMERS_NOTE',
      query: 'placeCustomers',
      columns: ['customer', 'place', ...FIGURES, 'revenueShare'],
    },
  ],
};

/** What each tab of the customers page asks and shows (one request per tab). */
export const CUSTOMERS_VIEWS: Readonly<Record<CustomersTab, StatsViewSpec>> = {
  customers: CUSTOMERS,
  places: PLACES,
};

/**
 * The tab a text of the URL names, the customers when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function customersTabOf(value: string | undefined): CustomersTab {
  return CUSTOMERS_TABS.find((tab) => tab === value) ?? 'customers';
}
