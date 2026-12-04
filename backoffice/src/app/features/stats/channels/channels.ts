import { Component } from '@angular/core';
import { StatsView } from '../stats-view';
import { StatsViewSpec } from '../stats-spec';

const FIGURES = ['salesCount', 'averageTicket', 'revenue'] as const;

/**
 * What the channels page asks and shows (one request): the mix over time is derived by the server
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
 * The channels page (`stats/channels`): the sold by how the order came in (counter, table,
 * reservation, delivery, pickup, eat in) with the sales and the average ticket of each (the rows by
 * store and channel summed by channel) and, by store and channel, the sales, the average ticket
 * and the sold, under the shared filter bar. Each sale counts in exactly one channel.
 */
@Component({
  selector: 'fc-stats-channels',
  imports: [StatsView],
  template: '<fc-stats-view [view]="view" />',
})
export class Channels {
  protected readonly view = CHANNELS_VIEW;
}
