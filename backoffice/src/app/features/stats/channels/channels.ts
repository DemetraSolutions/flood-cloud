import { Component } from '@angular/core';
import { StatsView } from '../stats-view';
import { StatsViewSpec } from '../stats-spec';

const FIGURES = ['salesCount', 'averageTicket', 'revenue'] as const;

/** What the channels page asks and shows (one request). */
export const CHANNELS_VIEW: StatsViewSpec = {
  title: 'STATS.CHANNELS.REPORT_TITLE',
  queries: [
    { id: 'channels', measures: ['revenue'], dimensions: ['orderChannel'] },
    { id: 'placeChannel', measures: [...FIGURES], dimensions: ['place', 'orderChannel'] },
    { id: 'channelTime', measures: ['revenue'], dimensions: ['day', 'orderChannel'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'channels',
      title: 'STATS.SECTION.REVENUE_BY_CHANNEL',
      query: 'channels',
      columns: ['orderChannel', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      table: false,
    },
    {
      kind: 'table',
      id: 'placeChannel',
      title: 'STATS.SECTION.PLACE_ORDER_CHANNEL',
      query: 'placeChannel',
      columns: ['place', 'orderChannel', ...FIGURES],
    },
    {
      kind: 'shareSeries',
      id: 'channelTime',
      title: 'STATS.SECTION.CHANNEL_MIX_TIME',
      note: 'STATS.SECTION.SHARE_TIME_NOTE',
      query: 'channelTime',
      time: 'day',
      dimension: 'orderChannel',
      measure: 'revenue',
    },
  ],
};

/**
 * The channels page (`stats/channels`): the sold by how the order came in (counter, table,
 * reservation, delivery, pickup, eat in) and, by store and channel, the sales, the average ticket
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
