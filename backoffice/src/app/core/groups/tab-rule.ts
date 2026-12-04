import { FeatureName } from './feature-catalog';

/**
 * What a tab of a record page needs to be shown, beyond the permission of the page itself. One
 * table of rules per feature is read by BOTH the tabs of the page and the global search, so the
 * two cannot drift apart.
 */
export interface TabRule {
  /** Module (feature) the group must have enabled. */
  readonly feature?: FeatureName;
  /** Platform administrators and dealers see the tab whether or not the group has the module. */
  readonly privilegedSkipsFeature?: true;
  /** Permission the user must also hold (on top of the one that opens the page). */
  readonly permission?: string;
}

/**
 * Whether the module a tab needs is available.
 *
 * @param rule The rule of the tab (`undefined` for a tab with no module).
 * @param privileged Whether the user is a platform administrator or a dealer.
 * @param hasFeature Reader of the features of the group.
 * @returns `true` when the tab has no module, the user skips it, or the group has it.
 */
export function tabFeatureAvailable(
  rule: TabRule | undefined,
  privileged: boolean,
  hasFeature: (name: FeatureName) => boolean,
): boolean {
  const feature = rule?.feature;
  return (
    feature === undefined ||
    (rule?.privilegedSkipsFeature === true && privileged) ||
    hasFeature(feature)
  );
}
