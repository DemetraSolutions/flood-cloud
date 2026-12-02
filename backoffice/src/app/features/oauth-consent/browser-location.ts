import { DOCUMENT } from '@angular/common';
import { inject, InjectionToken } from '@angular/core';

/** The `Location` of the browser window, injectable so that tests can observe a navigation. */
export const BROWSER_LOCATION = new InjectionToken<Pick<Location, 'assign'>>('BROWSER_LOCATION', {
  factory: () => inject(DOCUMENT).location,
});
