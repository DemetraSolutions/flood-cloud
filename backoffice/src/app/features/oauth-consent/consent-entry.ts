import { inject } from '@angular/core';
import { CanMatchFn, Router } from '@angular/router';
import { SessionService } from '../../core/session/session.service';
import { ConsentRequestHolder } from './consent-request-holder';

/** Name of the fragment parameter carrying the request id (`#request=fc_mrq_…`). */
const FRAGMENT_KEY = 'request';

/**
 * Entry of `/oauth/consent`: moves the request id from the URL fragment into memory, so that it
 * survives the login without ever being put in a query string (which a server would see), then
 * lets the page route match. An anonymous visitor is sent to the login with the plain
 * `/oauth/consent` as `returnUrl`; after the login the page finds the id in memory.
 */
export const consentEntry: CanMatchFn = () => {
  const router = inject(Router);
  const fragment = router.getCurrentNavigation()?.extractedUrl.fragment ?? null;
  const id = fragment === null ? null : new URLSearchParams(fragment).get(FRAGMENT_KEY);
  if (id !== null) {
    inject(ConsentRequestHolder).hold(id);
  }
  if (inject(SessionService).isAuthenticated()) {
    return false;
  }
  return router.createUrlTree(['/login'], { queryParams: { returnUrl: '/oauth/consent' } });
};
