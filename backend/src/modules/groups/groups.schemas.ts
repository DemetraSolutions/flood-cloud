import { PUBLIC_API_MAX_DAILY_QUOTA, PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE, PUBLIC_API_MIN_LIMIT } from '../../shared/security/public-api-limits.ts';
import { array, boolean, enumOf, integer, nullable, object, optional, personName, refine, string } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { FEATURES } from './features.ts';
import type { Feature } from './features.ts';
import { API_KEY_PATTERN, SLOT_END, SLOT_START } from './group.mapper.ts';
import { CRM_PROFILING_MONTHS_MAX, CRM_PROFILING_MONTHS_MIN, PROVIDERS } from './group.types.ts';
import type { Provider } from './group.types.ts';
import { ISO_639_1 } from './languages.ts';

/** Most languages a group can have. */
export const MAX_LANGUAGES = 10;

/** Most time slots of the statistics: with no overlap and no gap a day holds at most 24 one-hour slots; the bound only caps the payload. */
export const MAX_TIME_SLOTS = 48;

/** An hour slot as the request carries it. */
interface SlotInput {
  readonly from: string;
  readonly to: string;
}

/**
 * The hours of the day (0-23) a slot covers. `to` is the hour that closes the slot, so `06:00`-`12:00` covers 6..11. A slot whose
 * `to` is not after its `from` crosses midnight (`22:00`-`06:00` covers 22..23 and 0..5); `06:00`-`06:00` covers the whole day.
 */
function hoursOf(slot: SlotInput): number[] {
  const start = Number(slot.from.slice(0, 2));
  const end = Number(slot.to.slice(0, 2));
  const length = (end - start + 24) % 24 || 24;
  return Array.from({ length }, (_unused, offset) => (start + offset) % 24);
}

/**
 * Relative paths (`2`) of the slots that cover an hour already covered by an earlier slot.
 *
 * @param slots Validated slots, in request order.
 * @returns The indexes, as text, of the overlapping slots.
 */
export function overlappingSlots(slots: readonly SlotInput[]): string[] {
  const taken = new Set<number>();
  const found: string[] = [];
  slots.forEach((slot, index) => {
    const hours = hoursOf(slot);
    if (hours.some((hour) => taken.has(hour))) {
      found.push(String(index));
    }
    hours.forEach((hour) => taken.add(hour));
  });
  return found;
}

/**
 * Whether a non-empty list of slots leaves some hour of the day uncovered. An empty list is fine (the statistics use their defaults).
 *
 * @param slots Validated slots.
 * @returns `['']` (the list itself) when an hour is uncovered, none otherwise.
 */
export function uncoveredHours(slots: readonly SlotInput[]): string[] {
  if (slots.length === 0) {
    return [];
  }
  const covered = new Set(slots.flatMap(hoursOf));
  return covered.size === 24 ? [] : [''];
}

/** The list of time slots: whole hours, no overlap (reported on the offending slot), no gap (reported on the list), across midnight allowed, empty allowed. */
const timeSlots = refine(
  refine(array(object({ from: string({ max: 5, pattern: SLOT_START }), to: string({ max: 5, pattern: SLOT_END }) }), { max: MAX_TIME_SLOTS }), overlappingSlots, 'overlap'),
  uncoveredHours,
  'gap',
);

/** The time of day, `HH:mm`. */
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export const featuresShape = Object.fromEntries(FEATURES.map((feature) => [feature, optional(boolean())])) as { readonly [K in Feature]: Schema<boolean, true> };

/** The state of one integration in a request: switched on or off, and its key set (`null` removes it). The key is never returned. */
const integrationState = object({ enabled: optional(boolean()), apiKey: optional(nullable(string({ min: 16, max: 256, pattern: API_KEY_PATTERN, normalize: false }))) });

const integrationsShape = Object.fromEntries(PROVIDERS.map((provider) => [provider, optional(integrationState)])) as {
  readonly [K in Provider]: Schema<Infer<typeof integrationState>, true>;
};

/**
 * Body of the modification (`PATCH /v1/groups/{groupId}`, JSON Merge Patch). `features` and `integrations` are partial objects: a
 * flag left out keeps its value. Which fields a role may send is decided by the service (D-13), after the validation.
 */
export const patchGroupBody = object({
  name: optional(personName(200)),
  description: optional(nullable(string({ min: 1, max: 1000, trim: true }))),
  languages: optional(array(enumOf([...ISO_639_1]), { max: MAX_LANGUAGES, unique: true })),
  statsSettings: optional(
    object({
      openingTime: optional(nullable(string({ max: 5, pattern: TIME_OF_DAY }))),
      compressProductsCategories: optional(boolean()),
      timeSlots: optional(timeSlots),
      crmProfilingMonths: optional(integer({ min: CRM_PROFILING_MONTHS_MIN, max: CRM_PROFILING_MONTHS_MAX })),
    }),
  ),
  features: optional(object(featuresShape)),
  integrations: optional(object(integrationsShape)),
  demo: optional(boolean()),
  publicApi: optional(
    object({
      enabled: optional(boolean()),
      defaultRateLimitPerMinute: optional(integer({ min: PUBLIC_API_MIN_LIMIT, max: PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE })),
      defaultDailyQuota: optional(integer({ min: PUBLIC_API_MIN_LIMIT, max: PUBLIC_API_MAX_DAILY_QUOTA })),
      groupRateLimitPerMinute: optional(integer({ min: PUBLIC_API_MIN_LIMIT, max: PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE })),
      groupDailyQuota: optional(integer({ min: PUBLIC_API_MIN_LIMIT, max: PUBLIC_API_MAX_DAILY_QUOTA })),
    }),
  ),
});

/** Path parameters of `GET /v1/groups/{groupId}/integrations/{provider}/key`: the provider is one of the list of providers (allowlist), anything else is a `422`. The group is verified by the route. */
export const integrationKeyParams = object({ provider: enumOf([...PROVIDERS]) }, { allowUnknown: true });

/** Validated parameters of the read of an integration key. */
export type IntegrationKeyParams = Infer<typeof integrationKeyParams>;

/** Validated body of the modification of a group. */
export type PatchGroupBody = Infer<typeof patchGroupBody>;
