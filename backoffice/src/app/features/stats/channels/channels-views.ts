import { StatsViewSpec } from '../stats-spec';

/** The tabs of the channels page, in order. */
export const CHANNELS_TABS = ['mix', 'delivery'] as const;

/** A tab of the channels page. */
export type ChannelsTab = (typeof CHANNELS_TABS)[number];

/** The id of the query of the tab Delivery that feeds the card "Tipo d'ordine per ora" (which the page draws itself). */
export const ORDER_TYPE_HOUR_QUERY = 'orderTypeHour';

const FIGURES = ['salesCount', 'averageTicket', 'revenue'] as const;

/**
 * What the tab of the mix of the channels asks and shows (one request): the mix over time is derived by the server
 * (the view `shareSeries`, by day, week or month) and the answers of the queries come with it
 * (`tables`), also with the comparison.
 */
export const CHANNELS_VIEW: StatsViewSpec = {
  title: 'STATS.CHANNELS.REPORT_TITLE',
  server: { view: 'shareSeries', params: { mix: 'orderChannels' }, grain: true, tables: true },
  queries: [
    { id: 'channels', measures: ['revenue'], dimensions: ['orderChannel'] },
    { id: 'placeChannel', measures: [...FIGURES], dimensions: ['place', 'orderChannel'] },
    { id: 'channelTime', measures: ['revenue'], dimensions: ['day', 'orderChannel'] },
  ],
  sections: [
    {
      kind: 'shareSeries',
      id: 'channelTime',
      title: 'STATS.SECTION.CHANNEL_MIX_TIME',
      guide: 'channels.mix',
      note: 'STATS.SECTION.SHARE_TIME_NOTE',
      time: 'day',
      dimension: 'orderChannel',
      measure: 'revenue',
    },
    {
      kind: 'table',
      id: 'channels',
      title: 'STATS.SECTION.REVENUE_BY_CHANNEL',
      guide: 'channels.revenue',
      query: 'channels',
      columns: ['orderChannel', 'salesCount', 'averageTicket', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      // The sales and the average ticket of each channel: the rows by store and channel, summed by channel.
      join: {
        query: 'placeChannel',
        dimension: 'orderChannel',
        measures: ['salesCount', 'averageTicket'],
        title: 'STATS.SECTION.PLACE_ORDER_CHANNEL',
        sum: true,
      },
    },
    {
      kind: 'table',
      id: 'placeChannel',
      title: 'STATS.SECTION.PLACE_ORDER_CHANNEL',
      guide: 'channels.placeChannel',
      query: 'placeChannel',
      columns: ['place', 'orderChannel', ...FIGURES],
    },
  ],
};

/**
 * The delivery staff and the hours the types of order come in: plain queries, no view of the
 * server. The sales with no delivery user are one row ("Senza fattorino"), the users hidden from the
 * statistics another ("Operatori nascosti").
 */
export const DELIVERY_VIEW: StatsViewSpec = {
  title: 'STATS.CHANNELS.REPORT_TITLE_DELIVERY',
  queries: [
    {
      id: 'deliveryUsers',
      measures: [...FIGURES],
      dimensions: ['deliveryUser'],
      sort: { measure: 'revenue', direction: 'desc' },
    },
    {
      // Feeds the card "Tipo d'ordine per ora", which the page draws itself.
      id: ORDER_TYPE_HOUR_QUERY,
      measures: ['salesCount', 'revenue'],
      dimensions: ['orderType', 'hour'],
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'deliveryUsers',
      title: 'STATS.SECTION.DELIVERY_USERS',
      guide: 'channels.deliveryUsers',
      query: 'deliveryUsers',
      columns: ['deliveryUser', ...FIGURES],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      hidden: 'deliveryUser',
    },
  ],
};

/** What each tab of the channels page asks and shows (one request per tab). */
export const CHANNELS_VIEWS: Readonly<Record<ChannelsTab, StatsViewSpec>> = {
  mix: CHANNELS_VIEW,
  delivery: DELIVERY_VIEW,
};

/**
 * The tab a text of the URL names, the mix of the channels when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function channelsTabOf(value: string | undefined): ChannelsTab {
  return CHANNELS_TABS.find((tab) => tab === value) ?? 'mix';
}
