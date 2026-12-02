import { CRM_TAG_COLORS } from './crm.catalog.ts';
import { CRM_ID } from './crm.conditions.ts';
import { HIDDEN_CHARACTERS, array, enumOf, nullable, object, objectId, optional, personName, string, transform } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { atLeastOne } from '../product-catalog/entity.schemas.ts';

/** Largest body of a write of a tag or a segment, and of a preview: a rule of 20 conditions and 100 places fits in a fraction of it. */
export const CRM_DEFINITION_BODY_LIMIT = '16kb';

/** Largest body of a manual tagging: up to 500 customer ids. */
export const CRM_TAGGING_BODY_LIMIT = '32kb';

/** Longest name of a tag, and of a segment, in UTF-16 units. */
export const MAX_TAG_NAME = 40;
export const MAX_SEGMENT_NAME = 60;

/** Longest description of a tag or a segment. */
export const MAX_DESCRIPTION = 200;

/** Most places a rule names. */
export const MAX_RULE_PLACES = 100;

/** Most tags one manual tagging adds or removes, and most customers a bulk one names. */
export const MAX_TAGS_PER_CALL = 20;
export const MAX_CUSTOMERS_PER_CALL = 500;

/** A schema that takes any JSON value as it is: the filter of a rule or of a segment, which the closed catalog checks (`checkFilter`) against the profiling window of the group. */
const filterValue: Schema<unknown, false> = Object.freeze({ optional: false, parse: (value: unknown) => value }) as Schema<unknown, false>;

/** An id of an object (a place, a tag, a customer, a segment): exactly 24 lowercase hexadecimal characters. */
const idText = (): Schema<string, false> => transform(string({ min: 1, max: 64, normalize: false }), (value) => (CRM_ID.test(value) ? value : undefined), 'format');

/** A list of ids without repeats. */
const idList = (max: number, min = 0): Schema<string[], false> => array(idText(), { min, max, unique: true });

/** A description: trimmed, NFC, at most 200 units, without control or bidirectional characters. */
const description = (): Schema<string, false> => transform(string({ max: MAX_DESCRIPTION, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value) ? undefined : value), 'format');

const color = (): Schema<string, false> => enumOf(CRM_TAG_COLORS as readonly [string, ...string[]]);

const ruleShape = () => ({ placeIds: idList(MAX_RULE_PLACES), filter: filterValue });

/** The rule of a tag in a body: its mode, the places (empty is every place) and the filter. */
export const ruleBody = object({ mode: enumOf(['dynamic', 'earned']), ...ruleShape() });

/** The rule in a modification: the mode, when sent, must be the one the tag has (checked by the service). */
const patchRuleBody = object({ mode: optional(enumOf(['dynamic', 'earned'])), ...ruleShape() });

/** Body of `POST .../crm/tags`. The rule is required for an automatic tag and refused for a manual one (checked by the service). */
export const createTagBody = object({ name: personName(MAX_TAG_NAME), color: color(), description: optional(description()), kind: enumOf(['manual', 'automatic']), rule: optional(ruleBody) });

/** Validated body of a creation of a tag. */
export type CreateTagBody = Infer<typeof createTagBody>;

/** Body of `PATCH .../crm/tags/{tagId}`: any of the fields, at least one. The kind never changes. */
export const patchTagBody = atLeastOne(object({ name: optional(personName(MAX_TAG_NAME)), color: optional(color()), description: optional(nullable(description())), rule: optional(patchRuleBody) }));

/** Validated body of a modification of a tag. */
export type PatchTagBody = Infer<typeof patchTagBody>;

/** Body of `POST .../crm/tags/preview`: the rule to try. */
export const previewTagBody = object({ rule: ruleBody });

/** Validated body of the preview of a tag. */
export type PreviewTagBody = Infer<typeof previewTagBody>;

/** Body of `POST .../crm/segments`. */
export const createSegmentBody = object({ name: personName(MAX_SEGMENT_NAME), description: optional(description()), filter: filterValue });

/** Validated body of a creation of a segment. */
export type CreateSegmentBody = Infer<typeof createSegmentBody>;

/** Body of `PATCH .../crm/segments/{segmentId}`. */
export const patchSegmentBody = atLeastOne(object({ name: optional(personName(MAX_SEGMENT_NAME)), description: optional(nullable(description())), filter: optional(filterValue) }));

/** Validated body of a modification of a segment. */
export type PatchSegmentBody = Infer<typeof patchSegmentBody>;

/** Body of `POST .../crm/segments/preview`: the filter to try. */
export const previewSegmentBody = object({ filter: filterValue });

/** Validated body of the preview of a segment. */
export type PreviewSegmentBody = Infer<typeof previewSegmentBody>;

/** Body of the two libraries: nothing (they add every suggested entry the group does not have yet). */
export const libraryBody = object({});

/** Path parameters of the routes on one tag. */
export const tagParams = object({ tagId: objectId() }, { allowUnknown: true });

/** Path parameters of the routes on one segment. */
export const segmentParams = object({ segmentId: objectId() }, { allowUnknown: true });

/** Body of `POST .../crm/customer/tags`: the tags to add and to remove on one customer. */
export const customerTagsBody = object({ customerId: idText(), add: optional(idList(MAX_TAGS_PER_CALL)), remove: optional(idList(MAX_TAGS_PER_CALL)) });

/** Validated body of the manual tagging of one customer. */
export type CustomerTagsBody = Infer<typeof customerTagsBody>;

/** Body of `POST .../crm/customers/tags`: the same for up to 500 customers. */
export const customersTagsBody = object({ customerIds: idList(MAX_CUSTOMERS_PER_CALL, 1), add: optional(idList(MAX_TAGS_PER_CALL)), remove: optional(idList(MAX_TAGS_PER_CALL)) });

/** Validated body of the bulk manual tagging. */
export type CustomersTagsBody = Infer<typeof customersTagsBody>;
