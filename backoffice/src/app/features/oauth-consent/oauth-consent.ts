import { httpResource } from '@angular/common/http';
import { afterNextRender, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { TextField } from '../../shared/ui/text-field/text-field';
import { apiErrorOf } from '../profile/sessions';
import { BROWSER_LOCATION } from './browser-location';
import { ConsentRequestHolder } from './consent-request-holder';
import { OAuthConsentApi } from './oauth-consent-api';
import {
  ConsentDecision,
  ConsentRequest,
  isRequestId,
  isSafeRedirectUrl,
  redirectTitleKey,
} from './oauth-consent.types';

/** Codes with a message written for this page; the others use the generic message of the code. */
const PAGE_CODES = new Set([
  'FEATURE_DISABLED',
  'FORBIDDEN',
  'PASSWORD_CHANGE_REQUIRED',
  'NOT_FOUND',
]);

/**
 * Consent page of the OAuth authorization of an MCP client (`/oauth/consent?request=…`). The user
 * is already signed in; the page asks to approve (with the password again) or deny. The title
 * comes from where the authorization will be handed back to, never from the name the app declared
 * (shown only as unverified text). The request id lives only in the route; it is never stored,
 * logged or reported. The password is read, cleared from memory and sent in the body; the URL the
 * server returns carries a secret code, is checked (`https` or loopback `http`) and followed
 * without being kept.
 */
@Component({
  selector: 'fc-oauth-consent',
  imports: [Button, Checkbox, EmptyState, FormError, TextField, TPipe],
  templateUrl: './oauth-consent.html',
  styleUrl: './oauth-consent.css',
})
export class OAuthConsent {
  private readonly api = inject(OAuthConsentApi);
  private readonly location = inject(BROWSER_LOCATION);
  private readonly i18n = inject(I18nService);

  private readonly router = inject(Router);

  /**
   * Pending request id. It arrives in the URL fragment (never sent to a server), is taken from the
   * in-memory holder filled by the route guard, and is removed from the address bar at once.
   */
  protected readonly request = signal<string | null>(inject(ConsentRequestHolder).take());

  protected readonly valid = computed(() => isRequestId(this.request()));
  protected readonly detail = httpResource<ApiData<ConsentRequest>>(() =>
    this.valid() ? `/v1/oauth/consent/${this.request()}` : undefined,
  );
  protected readonly consent = computed(() => this.detail.value()?.data ?? null);

  protected readonly password = signal('');
  /** Whether the user also grants the anonymous customer trends (off until chosen). */
  protected readonly customerTrends = signal(false);
  protected readonly busy = signal(false);
  protected readonly deciding = signal<'approve' | 'deny' | null>(null);
  protected readonly done = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly passwordError = signal<string | null>(null);
  /** Code of a refusal that ends the flow (the request is gone or the policy turned MCP off). */
  private readonly fatal = signal<string | null>(null);

  private readonly now = signal(Date.now());
  protected readonly remainingMs = computed(() => {
    const expires = this.consent()?.expiresAt;
    return expires === undefined ? 0 : Math.max(0, new Date(expires).getTime() - this.now());
  });
  protected readonly expired = computed(() => this.consent() !== null && this.remainingMs() === 0);
  protected readonly countdown = computed(() => {
    const total = Math.ceil(this.remainingMs() / 1000);
    const seconds = String(total % 60).padStart(2, '0');
    return `${Math.floor(total / 60)}:${seconds}`;
  });
  protected readonly blocked = computed(() => this.busy() || this.expired() || this.done());
  protected readonly appTitle = computed(() => {
    const consent = this.consent();
    return consent === null ? '' : redirectTitleKey(consent.redirect);
  });
  protected readonly startedText = computed(() => {
    const consent = this.consent();
    return consent === null
      ? ''
      : formatDate(consent.startedAt, this.i18n.language() ?? DEFAULT_LANGUAGE, {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
  });

  /** A message that replaces the whole page: bad link, load failure, or a refusal that ends the flow. */
  protected readonly blocking = computed<{ title: string; message: string } | null>(() => {
    if (!this.valid()) {
      return this.block('NOT_FOUND');
    }
    const fatal = this.fatal();
    if (fatal !== null) {
      return this.block(fatal);
    }
    if (this.detail.error()) {
      // Every failure of an API call reaches here as an ApiError (the interceptor normalises it).
      const error = apiErrorOf(this.detail.error()) as ApiError;
      return PAGE_CODES.has(error.code) ? this.block(error.code) : this.generic(error);
    }
    return null;
  });

  constructor() {
    // The id must not stay in the address bar nor in the history entry.
    afterNextRender(() => {
      const [path] = this.router.url.split('#');
      if (path !== this.router.url) {
        void this.router.navigateByUrl(path, { replaceUrl: true });
      }
    });
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.password.set('');
    });
  }

  protected async approve(event: Event): Promise<void> {
    event.preventDefault();
    const password = this.password();
    if (password === '') {
      this.passwordError.set(this.i18n.t('OAUTH_CONSENT.PASSWORD_REQUIRED'));
      return;
    }
    this.password.set('');
    await this.decide('approve', {
      decision: 'approve',
      password,
      customerTrends: this.customerTrends(),
    });
  }

  protected async deny(): Promise<void> {
    this.password.set('');
    await this.decide('deny', { decision: 'deny' });
  }

  private async decide(kind: 'approve' | 'deny', body: ConsentDecision): Promise<void> {
    this.failure.set(null);
    this.passwordError.set(null);
    this.busy.set(true);
    this.deciding.set(kind);
    try {
      const result = await this.api.decide(this.request() as string, body);
      if (!isSafeRedirectUrl(result.redirectUrl, (this.consent() as ConsentRequest).redirect)) {
        this.failure.set(this.i18n.t('OAUTH_CONSENT.ERRORS.UNSAFE_REDIRECT'));
        return;
      }
      this.done.set(true);
      this.location.assign(result.redirectUrl);
    } catch (error) {
      this.reject(error);
    } finally {
      this.busy.set(false);
      this.deciding.set(null);
    }
  }

  private reject(error: unknown): void {
    // A failure that is not an ApiError has no code and ends in the generic message below.
    const code = (error as Partial<ApiError>).code;
    if (code === 'FEATURE_DISABLED' || code === 'NOT_FOUND') {
      this.fatal.set(code);
    } else if (code === 'FORBIDDEN') {
      // The server answers the same to a wrong password and to a role that is not allowed.
      this.passwordError.set(this.i18n.t('OAUTH_CONSENT.ERRORS.PASSWORD_REFUSED'));
    } else if (code === 'CONFLICT') {
      this.failure.set(this.i18n.t('OAUTH_CONSENT.ERRORS.TOO_MANY_APPS'));
    } else if (code === 'VALIDATION_ERROR') {
      // The request stays pending: the user can untick the trends and approve again.
      const trends = (error as ApiError).details.some(
        (detail) => detail.field === 'customerTrends',
      );
      if (trends) {
        this.failure.set(this.i18n.t('OAUTH_CONSENT.ERRORS.TRENDS_NOT_ALLOWED'));
      } else {
        this.passwordError.set(this.i18n.t('OAUTH_CONSENT.PASSWORD_REQUIRED'));
      }
    } else {
      this.failure.set(failureMessage(this.i18n, error));
    }
  }

  private block(code: string): { title: string; message: string } {
    return {
      title: this.i18n.t(`OAUTH_CONSENT.ERRORS.${code}_TITLE`),
      message: this.i18n.t(`OAUTH_CONSENT.ERRORS.${code}`),
    };
  }

  private generic(error: ApiError): { title: string; message: string } {
    return {
      title: this.i18n.t('OAUTH_CONSENT.ERRORS.LOAD_TITLE'),
      message: this.i18n.t(apiErrorMessageKey(error)),
    };
  }
}
