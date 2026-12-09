import { computed, EnvironmentProviders, Provider, signal, WritableSignal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { provideRouter } from '@angular/router';
import { GroupContext } from '../app/core/groups/group-context';
import { GroupFeatures } from '../app/core/groups/group-features';
import { flattenDictionary } from '../app/core/i18n/dictionary';
import { I18nService } from '../app/core/i18n/i18n.service';
import { AccessConditions } from '../app/core/layout/menu';
import { SEARCH_ENTRIES } from '../app/core/search/search-entries';
import { SearchIndexService } from '../app/core/search/search-index.service';
import { DataSearchService } from '../app/core/search/data-search.service';
import { SessionService } from '../app/core/session/session.service';
import { Role } from '../app/core/session/session.types';
import { FEATURE_NAMES } from '../app/core/groups/feature-catalog';

/** An id that looks like the one of a group. */
export const GROUP_ID = '665f1c2e9b1d4a0012ab34a1';

/** The Italian dictionary of the application, as the translation service has it. */
export const IT: ReadonlyMap<string, string> = flattenDictionary(
  JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')),
);

function collect(conditions: AccessConditions | undefined, into: Set<string>): void {
  if (conditions === undefined) {
    return;
  }
  for (const permission of [
    conditions.permission,
    ...(conditions.permissions ?? []),
    ...(conditions.anyPermission ?? []),
  ]) {
    if (permission !== undefined) {
      into.add(permission);
    }
  }
  collect(conditions.allRouteConditions, into);
}

/** Every permission any entry of the search mentions. */
export const ALL_PERMISSIONS: readonly string[] = (() => {
  const all = new Set<string>();
  for (const entry of SEARCH_ENTRIES) {
    collect(entry, all);
    collect(entry.opens, all);
  }
  return [...all];
})();

/** What a test can change while it runs. */
export interface SearchWorld {
  readonly role: WritableSignal<Role | null>;
  readonly permissions: WritableSignal<ReadonlySet<string>>;
  readonly features: WritableSignal<ReadonlySet<string>>;
  readonly groupId: WritableSignal<string | null>;
  /** Whether the user manages the permissions of other users (the flag of the session). */
  readonly managesPermissions: WritableSignal<boolean>;
  readonly language: WritableSignal<number>;
  /** Session status; the global search works only while it is `authenticated`. */
  readonly status: WritableSignal<string>;
  readonly service: SearchIndexService;
}

/** Who the user is in a test: everything on by default. */
export interface WorldOptions {
  readonly role?: Role;
  readonly permissions?: readonly string[];
  readonly features?: readonly string[];
  readonly groupId?: string | null;
  readonly managesPermissions?: boolean;
  /**
   * Whether the search of the data is the real one (default). `false` replaces it with one that
   * never searches, for the tests of the functions and of the manual.
   */
  readonly data?: boolean;
}

/**
 * Configures the TestBed with a search service on fakes of the session, the features, the
 * working group and the dictionary, all driven by signals so that a test can change them.
 * `extraProviders` come last, so they win over the defaults (e.g. a router with real routes).
 */
export function searchWorld(
  {
    role: startRole = 'PSA',
    permissions: startPermissions = ALL_PERMISSIONS,
    features: startFeatures = FEATURE_NAMES,
    groupId: startGroup = GROUP_ID,
    managesPermissions: startManages = true,
    data = true,
  }: WorldOptions = {},
  extraProviders: readonly (Provider | EnvironmentProviders)[] = [],
): SearchWorld {
  const role = signal<Role | null>(startRole);
  const permissions = signal<ReadonlySet<string>>(new Set(startPermissions));
  const features = signal<ReadonlySet<string>>(new Set(startFeatures));
  const groupId = signal<string | null>(startGroup);
  const managesPermissions = signal(startManages);
  const language = signal(0);
  const status = signal('authenticated');
  const session = {
    me: computed(() =>
      role() === null ? null : { role: role(), canManagePermissions: managesPermissions() },
    ),
    can: (permission: string) => permissions().has(permission),
    status,
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: SessionService, useValue: session },
      { provide: GroupFeatures, useValue: { enabled: (name: string) => features().has(name) } },
      { provide: GroupContext, useValue: { groupId } },
      {
        provide: I18nService,
        useValue: {
          // Reading the signal makes the labels follow a language change.
          t: (key: string, params?: Record<string, string | number>) => {
            language();
            return IT.get(key)!.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name]));
          },
        },
      },
      ...(data
        ? []
        : [
            {
              provide: DataSearchService,
              useValue: {
                view: signal({ status: 'idle', sections: [], partial: false, failure: null }),
                linkContext: signal({}),
                requestText: signal(''),
                tabSplit: signal(null),
                setText: vi.fn(),
              },
            },
          ]),
      ...extraProviders,
    ],
  });
  return {
    role,
    permissions,
    features,
    groupId,
    managesPermissions,
    language,
    status,
    service: TestBed.inject(SearchIndexService),
  };
}
