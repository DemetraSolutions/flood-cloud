import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { defer, filter, map, tap } from 'rxjs';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { UmMode } from '../../core/um/um-mode';
import { apiErrorOf } from '../profile/sessions';
import {
  compareRequestOf,
  isCompareResponse,
  liftedQueries,
  StatsCompareResponse,
} from './stats-compare';
import { StatsFilters, StatsReference } from './stats-filters';
import { DayRange, Grain } from './stats-period';
import { ServerViewSpec } from './stats-spec';
import { StatsRequestGate } from './stats-request-gate';
import { StatsProgress, statsStream } from './stats-stream';
import { AnyViewResponse, isViewResponse, viewAnswerOf, viewRequestOf } from './stats-views';
import { StatsFilterBody, StatsQuery, StatsResponse } from './stats.types';

/**
 * Dictionary key of the message for a failed statistics request: what to do about it, which
 * depends on the code (`422` the period or the filters, `STATS_TOO_HEAVY` reduce the period,
 * `BUSY` and `RATE_LIMITED` try again soon, `STATS_TIMEOUT`, `STATS_UNAVAILABLE`, `PROVIDER_ERROR`
 * for the answer the server could not use); anything else uses the central mapping.
 *
 * @param error The failure.
 */
export function statsErrorKey(error: ApiError): string {
  switch (error.code) {
    case 'VALIDATION_ERROR':
      return 'STATS.ERROR.VALIDATION';
    case 'STATS_TOO_HEAVY':
      return 'STATS.ERROR.TOO_HEAVY';
    case 'BUSY':
    case 'RATE_LIMITED':
      return 'STATS.ERROR.BUSY';
    case 'STATS_TIMEOUT':
      return 'STATS.ERROR.TIMEOUT';
    case 'STATS_UNAVAILABLE':
      return 'STATS.ERROR.UNAVAILABLE';
    case 'PROVIDER_ERROR':
      return 'STATS.ERROR.BAD_ANSWER';
    default:
      return apiErrorMessageKey(error);
  }
}

/**
 * Reads statistics for the page that calls it: one streamed request (`POST …/stats/query/stream`,
 * NDJSON read while it arrives, see {@link statsStream}) with the filters of the section and the
 * queries the page asks for. With a `reference` it is one comparison instead
 * (`POST …/stats/compare/stream`, see {@link compareRequestOf}): the same queries over the period
 * and over its reference, the ones with a `limit` read whole (see {@link liftedQueries}). It must
 * run in an injection context below the shell of the statistics, which provides
 * {@link StatsFilters}. See {@link injectStatsRequest} for what the request does while it runs.
 *
 * A page the server computes (`server`, see {@link StatsViewSpec.server}) sends the view
 * (`POST …/stats/views/stream`, see {@link viewRequestOf}) instead of the questions, which it
 * ignores (the view carries the answers of the queries itself when it is asked for them, also
 * with a reference: one request, never two); the answer is a {@link AnyViewResponse}.
 *
 * @param queries The questions, `null` while the page is not ready to ask them. Keep it a
 *   `computed`: a new array is a new request.
 * @param filterBody The filters to send, `null` while they are not valid; the filters of the
 *   section by default (a page that fixes its own period gives its own).
 * @param reference What to compare the period with, `null` (the default) for a plain query.
 * @param server The view of the server the page asks for, `null` (the default) for a page that sends questions.
 * @param grain The granularity the page is read at, for a view that takes it (by day by default).
 */
export function injectStatsQuery(
  queries: () => readonly StatsQuery[] | null,
  filterBody?: () => StatsFilterBody | null,
  reference: () => StatsReference | null = () => null,
  server: () => ServerViewSpec | null = () => null,
  grain: () => Grain = () => 'day',
) {
  const filters = inject(StatsFilters);
  return injectStatsRequest<StatsResponse | StatsCompareResponse | AnyViewResponse>(
    () => {
      if (server() !== null) {
        return 'stats/views/stream';
      }
      return reference() === null ? 'stats/query/stream' : 'stats/compare/stream';
    },
    () => {
      const body = (filterBody ?? filters.body)();
      const view = server();
      if (body === null) {
        return null;
      }
      if (view !== null) {
        return viewRequestOf(view, body, reference(), grain());
      }
      const asked = queries();
      const compared = reference();
      if (asked === null || asked.length === 0) {
        return null;
      }
      return compared === null
        ? { ...body, queries: asked }
        : compareRequestOf(body, compared, liftedQueries(asked));
    },
    (answer) => {
      if (isViewResponse(answer)) {
        return viewAnswerOf(answer).meta.period;
      }
      return isCompareResponse(answer) ? answer.meta.b.period : answer.meta.period;
    },
  );
}

/**
 * Reads one streamed statistics answer of a route of the group (`POST /v1/groups/{groupId}/<path>`,
 * NDJSON). It must run in an injection context below the shell of the statistics, which provides
 * {@link StatsFilters}.
 *
 * - The request follows the body: when it changes, the request that is still running is cancelled
 *   and a new one is sent (so a slow answer to old filters never lands).
 * - When the elevated ("UM") mode is turned on or off the answer is read again.
 * - While the body is `null` (the filters are not valid, the page has nothing to ask) nothing is sent.
 * - Failures, including the ones that arrive inside the stream, are turned into a message the
 *   user can act on (see {@link statsErrorKey}).
 * - While the answer is computed `progress` says how far the server is (`null` before its first
 *   line); `cancel` stops the request, the page then shows that the extraction was cancelled and
 *   `reload` (or any change of the body) starts it again.
 * - At most two answers are read at the same time over the whole backoffice: the others wait their
 *   turn showing the extraction as running (see {@link StatsRequestGate}).
 * - With `period`, the days the server resolved for the period are published to the filter bar,
 *   and cleared while a new answer is awaited.
 *
 * @param path Path of the stream route, relative to the group (`stats/query/stream`), or what gives it.
 * @param body The body to send, `null` while there is nothing to ask. Keep it a `computed`.
 * @param period The days an answer resolved, for the filter bar; omitted for a page that has its own filters.
 */
export function injectStatsRequest<T>(
  path: string | (() => string),
  body: () => object | null,
  period?: (answer: T) => DayRange,
) {
  const filters = inject(StatsFilters);
  const i18n = inject(I18nService);
  const um = inject(UmMode);
  const http = inject(HttpClient);
  const gate = inject(StatsRequestGate);
  const lastProgress = signal<StatsProgress | null>(null);
  const request = computed(() => {
    // The elevated mode is the server's, but a change of it asks for the answer again.
    um.active();
    const asked = body();
    const groupId = filters.groupId();
    if (asked === null || groupId === null) {
      return undefined;
    }
    const route = typeof path === 'string' ? path : path();
    return { groupId, url: `/v1/groups/${encodeURIComponent(groupId)}/${route}`, body: asked };
  });
  // Cancelled by the user: until the request changes (or `reload`) nothing is sent.
  const cancelled = linkedSignal<unknown, boolean>({ source: request, computation: () => false });
  const read = rxResource({
    params: () => (cancelled() ? undefined : request()),
    stream: ({ params }) =>
      // The cards of a page each read their own answer: they take turns (see StatsRequestGate).
      gate
        .queued(
          defer(() => {
            lastProgress.set(null);
            return statsStream(http, params.url, params.body, 'result');
          }),
        )
        .pipe(
          tap((step) => {
            if (step.type === 'progress') {
              lastProgress.set({ done: step.done, total: step.total });
            }
          }),
          filter((step) => step.type === 'result'),
          // The answer carries the group it was read for: after a change of group the previous
          // one is never shown (the personal data of the CRM must not outlive its group).
          map((step) => ({ groupId: params.groupId, data: step.data as T })),
        ),
  });
  const failure = computed(() => apiErrorOf(read.error()));
  const response = computed(() => {
    const answer = read.hasValue() ? read.value() : null;
    return answer !== null && answer.groupId === filters.groupId() ? answer.data : null;
  });
  if (period !== undefined) {
    effect(() => {
      const answer = response();
      filters.showResolved(read.isLoading() || answer === null ? null : period(answer));
    });
  }
  const loading = computed(() => read.isLoading());
  return {
    /** The answer, `null` until there is one (the previous answer stays while a new one is read). */
    response,
    /** A request is running. */
    loading,
    /** How far the running request is, `null` when none runs or the server has not said yet. */
    progress: computed(() => (loading() ? lastProgress() : null)),
    /** The user cancelled the extraction and nothing has been asked since. */
    cancelled: cancelled.asReadonly(),
    /** The failure of the last request, `null` when there is none. */
    failure,
    /** Its message for the user (already translated), `null` when there is no failure. */
    errorMessage: computed(() => {
      if (cancelled()) {
        return i18n.t('STATS.PROGRESS.CANCELLED');
      }
      if (read.error() === undefined) {
        return null;
      }
      const error = failure();
      return i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : statsErrorKey(error));
    }),
    /** Request id of the failure, for support. */
    requestId: computed(() => failure()?.requestId ?? null),
    /** Stops the running request. */
    cancel: () => {
      // An idle resource does not abort the load in flight, `set` does.
      read.set(undefined);
      cancelled.set(true);
    },
    /** Reads again with the same filters (after a cancel too). */
    reload: () => (cancelled() ? cancelled.set(false) : read.reload()),
  };
}
