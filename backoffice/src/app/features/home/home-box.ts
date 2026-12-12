import { computed, Signal } from '@angular/core';
import { apiErrorMessageKey } from '../../core/api/api-error';
import type { I18nService } from '../../core/i18n/i18n.service';
import { WidgetCardState } from '../../shared/ui/widget-card/widget-card';
import { apiErrorOf } from '../profile/sessions';

/** What a box needs from the resource that feeds it. */
export interface BoxResource {
  error(): unknown;
  hasValue(): boolean;
}

/** The state of a box: it fails, loads, is empty or is ready on its own, whatever the other boxes do. */
export function boxState(
  resource: BoxResource,
  isEmpty: () => boolean,
): Signal<WidgetCardState> {
  return computed(() =>
    resource.error() !== undefined
      ? 'error'
      : !resource.hasValue()
        ? 'loading'
        : isEmpty()
          ? 'empty'
          : 'ready',
  );
}

/** The message and the request id of the error of a box (a generic message when it is not an API error). */
export function boxError(
  resource: Pick<BoxResource, 'error'>,
  i18n: Pick<I18nService, 't'>,
): Signal<{ message: string; requestId: string | null }> {
  return computed(() => {
    const error = apiErrorOf(resource.error());
    return {
      message: i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error)),
      requestId: error?.requestId ?? null,
    };
  });
}
