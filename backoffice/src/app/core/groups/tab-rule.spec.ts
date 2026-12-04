import { tabFeatureAvailable } from './tab-rule';

describe('tabFeatureAvailable', () => {
  const none = () => false;
  const all = () => true;

  it('shows a tab with no rule or no module', () => {
    expect(tabFeatureAvailable(undefined, false, none)).toBe(true);
    expect(tabFeatureAvailable({ permission: 'sales:read' }, false, none)).toBe(true);
  });

  it('asks the group for the module', () => {
    expect(tabFeatureAvailable({ feature: 'media' }, false, all)).toBe(true);
    expect(tabFeatureAvailable({ feature: 'media' }, false, none)).toBe(false);
    expect(tabFeatureAvailable({ feature: 'media' }, true, none)).toBe(false);
  });

  it('lets platform administrators and dealers skip the module when the rule says so', () => {
    const rule = { feature: 'cash', privilegedSkipsFeature: true } as const;
    expect(tabFeatureAvailable(rule, true, none)).toBe(true);
    expect(tabFeatureAvailable(rule, false, none)).toBe(false);
    expect(tabFeatureAvailable(rule, false, all)).toBe(true);
  });
});
