import { isDeepStrictEqual } from 'node:util';
import type { Feature } from './features.ts';
import type { Group, GroupChanges, Provider, PublicApiSettings } from './group.types.ts';
import type { PatchGroupBody } from './groups.schemas.ts';

/** The fields of the modification body, in the order they are reported. */
export const PATCH_FIELDS = Object.freeze(['name', 'description', 'languages', 'statsSettings', 'features', 'integrations', 'demo', 'publicApi'] as const);

/** A field of the modification body. */
export type PatchField = (typeof PATCH_FIELDS)[number];

/**
 * The fields of the modification each role may send (D-13): name, description, languages and statistics settings are for the PSA,
 * the dealer and the group administrator; features and integrations for the PSA and the dealer; `demo` for the PSA only; `publicApi` is the PSA's to change, but a dealer may send it with the values it already has (the
 * service refuses a dealer who changes a value: the reserved-field rule).
 * `status` and `trash` are not here at all: they have their own actions. A role that is not listed may send nothing.
 */
export const EDITABLE_FIELDS: Readonly<Record<string, readonly PatchField[]>> = Object.freeze({
  PSA: PATCH_FIELDS,
  D: PATCH_FIELDS.filter((field) => field !== 'demo'),
  SA: PATCH_FIELDS.filter((field) => field !== 'demo' && field !== 'features' && field !== 'integrations' && field !== 'publicApi'),
});

/**
 * The fields of a request a role may not send.
 *
 * @param role Role of the caller.
 * @param patch The validated body.
 * @returns The names of the refused fields, in a stable order; empty when the request is allowed.
 */
export function forbiddenFields(role: string, patch: PatchGroupBody): PatchField[] {
  const allowed = EDITABLE_FIELDS[role] ?? [];
  return PATCH_FIELDS.filter((field) => patch[field] !== undefined && !allowed.includes(field));
}

/**
 * The providers named in a request whose integration, once the request is applied, is on and has no key: the server generates one for each. A key stored stays: it is never regenerated on its own. The only way to
 * ask for a new key is to remove the current one (`apiKey: null`) while the integration is, or becomes, on.
 *
 * @param before The group as it is.
 * @param patch The validated body.
 * @returns The providers that need a generated key, in the order of the request.
 */
export function providersNeedingKey(before: Group, patch: PatchGroupBody): Provider[] {
  return (Object.entries(patch.integrations ?? {}) as Array<[Provider, { enabled?: boolean; apiKey?: string | null }]>)
    .filter(([provider, state]) => {
      const stored = before.integrations[provider];
      const keySet = state.apiKey === undefined ? stored.apiKeySet : state.apiKey !== null;
      return (state.enabled ?? stored.enabled) && !keySet;
    })
    .map(([provider]) => provider);
}

type IntegrationsBody = NonNullable<PatchGroupBody['integrations']>;
type IntegrationBody = NonNullable<IntegrationsBody[Provider]>;

/** Rebuilds the `integrations` of a body, applying `change` to the state of each of the given providers (the other providers and fields are untouched). */
function mapIntegrations(patch: PatchGroupBody, providers: readonly Provider[], change: (state: IntegrationBody) => IntegrationBody): PatchGroupBody {
  if (providers.length === 0) {
    return patch;
  }
  const integrations = Object.fromEntries(Object.entries(patch.integrations ?? {}).map(([provider, state]) => [provider, providers.includes(provider as Provider) ? change(state as IntegrationBody) : state])) as IntegrationsBody;
  return { ...patch, integrations };
}

/**
 * The body with a new key set on each of the given integrations, which replaces any `apiKey` the request had for them (a `null`: the request removed the key and wanted a new one).
 *
 * @param patch The validated body.
 * @param providers The providers that need a key ({@link providersNeedingKey}).
 * @param generate Generator of a key.
 */
export function withGeneratedKeys(patch: PatchGroupBody, providers: readonly Provider[], generate: () => string): PatchGroupBody {
  return mapIntegrations(patch, providers, (state) => ({ ...state, apiKey: generate() }));
}

/**
 * The body without the `apiKey` of the given integrations: what is left of a request whose generated keys lost the race to a key written meanwhile.
 *
 * @param patch The validated body.
 * @param providers The providers whose key the request must not touch.
 */
export function withoutKeys(patch: PatchGroupBody, providers: readonly Provider[]): PatchGroupBody {
  return mapIntegrations(patch, providers, ({ apiKey: _apiKey, ...state }) => state);
}

/**
 * What a request really changes: the fields whose new value differs from the stored one. A request that
 * repeats the current values gives an empty result, so nothing is written and nothing is logged.
 *
 * @param before The group as it is.
 * @param patch The validated body.
 * @returns The differences, in the shape the legacy update is built from.
 */
export function changesOf(before: Group, patch: PatchGroupBody): GroupChanges {
  const features = (Object.entries(patch.features ?? {}) as Array<[Feature, boolean]>).filter(([feature, on]) => before.features[feature] !== on);
  const integrations = (Object.entries(patch.integrations ?? {}) as Array<[Provider, { enabled?: boolean; apiKey?: string | null }]>).flatMap(([provider, state]) => {
    const stored = before.integrations[provider];
    // The key is never read, so a new one is always a change; removing one is a change only if there is one.
    const apiKey = state.apiKey !== undefined && (state.apiKey !== null || stored.apiKeySet) ? { apiKey: state.apiKey } : {};
    const enabled = state.enabled !== undefined && state.enabled !== stored.enabled ? { enabled: state.enabled } : {};
    return Object.keys({ ...apiKey, ...enabled }).length === 0 ? [] : [[provider, { ...enabled, ...apiKey }] as const];
  });
  const stats = patch.statsSettings;
  const statsChanges = {
    ...(stats?.openingTime !== undefined && stats.openingTime !== before.statsSettings.openingTime ? { openingTime: stats.openingTime } : {}),
    ...(stats?.compressProductsCategories !== undefined && stats.compressProductsCategories !== before.statsSettings.compressProductsCategories
      ? { compressProductsCategories: stats.compressProductsCategories }
      : {}),
    ...(stats?.crmProfilingMonths !== undefined && stats.crmProfilingMonths !== before.statsSettings.crmProfilingMonths ? { crmProfilingMonths: stats.crmProfilingMonths } : {}),
    ...(stats?.timeSlots !== undefined && !isDeepStrictEqual(stats.timeSlots, before.statsSettings.timeSlots) ? { timeSlots: stats.timeSlots } : {}),
  };
  const publicApi = (Object.entries(patch.publicApi ?? {}) as Array<[keyof PublicApiSettings, boolean | number]>).filter(([name, value]) => before.publicApi[name] !== value);
  return {
    ...(patch.name !== undefined && patch.name !== before.name ? { name: patch.name } : {}),
    ...(patch.description !== undefined && patch.description !== before.description ? { description: patch.description } : {}),
    ...(patch.languages !== undefined && !isDeepStrictEqual(patch.languages, before.languages) ? { languages: patch.languages } : {}),
    ...(Object.keys(statsChanges).length > 0 ? { statsSettings: statsChanges } : {}),
    ...(features.length > 0 ? { features: Object.fromEntries(features) } : {}),
    ...(integrations.length > 0 ? { integrations: Object.fromEntries(integrations) } : {}),
    ...(patch.demo !== undefined && patch.demo !== before.demo ? { demo: patch.demo } : {}),
    ...(publicApi.length > 0 ? { publicApi: Object.fromEntries(publicApi) } : {}),
  };
}
