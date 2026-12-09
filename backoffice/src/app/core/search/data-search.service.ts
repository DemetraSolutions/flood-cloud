import { HttpClient, HttpParams } from '@angular/common/http';
import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { Subscription } from 'rxjs';
import { DataLinkContext } from './data-search-links';
import { buildTabCatalog, splitTabPhrase, TabSplit } from './data-search-tabs';
import { ApiData } from '../api/api.types';
import { GroupContext } from '../groups/group-context';
import { GroupFeatures } from '../groups/group-features';
import { I18nService } from '../i18n/i18n.service';
import { SessionService } from '../session/session.service';
import {
  DATA_SEARCH_TYPES,
  DataSearchAnswer,
  DataSearchFailure,
  DataSearchView,
} from './data-search.types';

/** Shortest text sent to the backend (the backend refuses less). */
export const DATA_MIN_LENGTH = 2;

/** Longest text sent to the backend (the backend refuses more; the functions still work). */
export const DATA_MAX_LENGTH = 64;

/** Pause after the last key before the request goes out. */
export const DATA_DEBOUNCE_MS = 250;

/**
 * Control, bidirectional and zero-width characters: the backend rejects them (422), so no request
 * is made for a text that holds one. Same set as the backend validation.
 */
const HIDDEN_CHARACTERS =
  /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069\u200B-\u200F\u061C\uFEFF\u2060-\u2064]/;

/** Permissions of which one is enough to search the data of a group. */
export const GROUP_SEARCH_PERMISSIONS = [
  'products:read',
  'contacts:read',
  'fidelity:read',
  'companies:read',
  'places:read',
  'users:read',
] as const;

/** Permissions of which one is enough to search the data across groups (PSA and dealers). */
export const CROSS_SEARCH_PERMISSIONS = [
  'groups:read',
  'dealers:read',
  'companies:read',
  'places:read',
  'users:read',
] as const;

/** What the next request is: where, for what text, and for which permissions. */
interface Target {
  readonly url: string;
  readonly text: string;
  /** Identifies the request: another group, permissions or text is another key. */
  readonly key: string;
}

/** The outcome of the request of a key. */
interface Outcome {
  readonly key: string;
  readonly answer: DataSearchAnswer | null;
  readonly failure: DataSearchFailure | null;
}

const IDLE: DataSearchView = { status: 'idle', sections: [], partial: false, failure: null };
const LOADING: DataSearchView = { ...IDLE, status: 'loading' };

/**
 * The "data" source of the global search: the records of the backend that match the text, one
 * section per type (`GET /v1/groups/{groupId}/search`, or `GET /v1/search` for a PSA or dealer
 * with no working group).
 *
 * It asks only what the user may ask: no request (and no loading state) unless the session is
 * authenticated and the user holds a read permission of at least one searchable type for the
 * scope of the moment. The text must have 2 to 64 characters once trimmed; the request goes out
 * after a pause of typing, a new text aborts the one in flight, and an answer is shown only while
 * it is the answer to the current text, group and permissions: a late answer is dropped, and
 * everything is forgotten as soon as the text, the group, the permissions or the session change.
 *
 * When the text ends or starts with the name of a tab of a record page ("bar centrale depositi"),
 * the request is for the record text only ({@link DataSearchService.requestText}, still ONE
 * request) and {@link DataSearchService.tabSplit} says which tab each type names; the panel then
 * opens that tab of the records it may open.
 *
 * Nothing is persisted: no storage, no URL, no cache. The text typed travels only as a query
 * parameter of the request.
 */
@Service()
export class DataSearchService {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly groups = inject(GroupContext);
  private readonly features = inject(GroupFeatures);
  private readonly i18n = inject(I18nService);

  private readonly text = signal('');
  private readonly outcome = signal<Outcome | null>(null);

  /** The phrases that name a tab, in the language of the moment. */
  private readonly tabCatalog = computed(() => buildTabCatalog((key) => this.i18n.t(key)));

  /**
   * The typed text split into the record text and a tab phrase ("bar centrale depositi"), or
   * `null` when it has none. Only the record text is searched.
   */
  readonly tabSplit = computed<TabSplit | null>(() =>
    splitTabPhrase(this.text(), this.tabCatalog(), DATA_MIN_LENGTH),
  );

  /** The text the backend is asked for: the record text of a split, the typed text otherwise. */
  readonly requestText = computed(() => this.tabSplit()?.remainder ?? this.text().trim());

  /** The endpoint of the moment, `null` when this user may not search data at all. */
  private readonly endpoint = computed<{ url: string; permissions: readonly string[] } | null>(
    () => {
      if (this.session.status() !== 'authenticated') {
        return null;
      }
      const groupId = this.groups.groupId();
      if (groupId !== null) {
        return GROUP_SEARCH_PERMISSIONS.some((permission) => this.session.can(permission))
          ? { url: `/v1/groups/${groupId}/search`, permissions: GROUP_SEARCH_PERMISSIONS }
          : null;
      }
      const role = this.session.me()?.role;
      return (role === 'PSA' || role === 'D') &&
        CROSS_SEARCH_PERMISSIONS.some((permission) => this.session.can(permission))
        ? { url: '/v1/search', permissions: CROSS_SEARCH_PERMISSIONS }
        : null;
    },
  );

  /** The request to make now, `null` while there is nothing to ask. */
  private readonly target = computed<Target | null>(
    () => {
      const endpoint = this.endpoint();
      const text = this.requestText();
      if (
        endpoint === null ||
        text.length < DATA_MIN_LENGTH ||
        text.length > DATA_MAX_LENGTH ||
        HIDDEN_CHARACTERS.test(text)
      ) {
        return null;
      }
      const held = endpoint.permissions.map((permission) => (this.session.can(permission) ? 1 : 0));
      return { url: endpoint.url, text, key: `${endpoint.url}|${held.join('')}|${text}` };
    },
    // The same request is the same target: an unrelated change of the profile does not repeat it.
    { equal: (a, b) => a?.key === b?.key },
  );

  /** What to show: nothing, a search in progress, its answer or its failure. */
  readonly view = computed<DataSearchView>(() => {
    const target = this.target();
    if (target === null) {
      return IDLE;
    }
    const outcome = this.outcome();
    if (outcome === null || outcome.key !== target.key) {
      return LOADING;
    }
    if (outcome.failure !== null) {
      return { ...IDLE, status: 'error', failure: outcome.failure };
    }
    const answer = outcome.answer!;
    return {
      status: 'ready',
      // Unknown types are ignored: the panel knows how to open only the ones it was built for.
      sections: answer.sections.filter((section) => DATA_SEARCH_TYPES.includes(section.type)),
      partial: answer.partial.length > 0,
      failure: null,
    };
  });

  /**
   * What the links of the results are resolved against: the user (permissions, role, modules of
   * the group) and the working group, with the same rule as the menu and the search of functions.
   */
  readonly linkContext = computed<DataLinkContext>(() => {
    const groupId = this.groups.groupId();
    const me = this.session.me();
    return {
      groupId,
      access: {
        can: (permission) => this.session.can(permission),
        hasFeature: (feature) => this.features.enabled(feature),
        role: me?.role,
        hasGroup: groupId !== null,
        managesPermissions: me?.canManagePermissions === true,
      },
    };
  });

  constructor() {
    effect((onCleanup) => {
      const target = this.target();
      untracked(() => this.outcome.set(null));
      if (target === null) {
        return;
      }
      let running: Subscription | null = null;
      const timer = setTimeout(() => {
        running = this.http
          .get<ApiData<DataSearchAnswer>>(target.url, {
            params: new HttpParams().set('q', target.text),
          })
          .subscribe({
            next: ({ data }) => this.outcome.set({ key: target.key, answer: data, failure: null }),
            error: (error: { status?: number }) =>
              this.outcome.set({
                key: target.key,
                answer: null,
                failure: error.status === 429 ? 'rateLimited' : 'failed',
              }),
          });
      }, DATA_DEBOUNCE_MS);
      // A new target, or none, cancels the pause and aborts the request in flight.
      onCleanup(() => {
        clearTimeout(timer);
        running?.unsubscribe();
      });
    });
  }

  /**
   * Sets the text to search. The panel calls it at every key; the request goes out after the
   * pause of typing and only if the text, the user and the working group allow a search.
   *
   * @param text What the user typed (not trimmed); it is normalized to NFC.
   */
  setText(text: string): void {
    // The backend normalizes to NFC before it counts and checks the text: do the same.
    this.text.set(text.normalize('NFC'));
  }
}
