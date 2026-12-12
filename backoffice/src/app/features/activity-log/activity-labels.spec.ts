import {
  activityActionLabel,
  activityActorName,
  activityCategoryLabel,
  activityOutcomeLabel,
  CATEGORY_TONES,
  OUTCOME_TONES,
} from './activity-labels';
import { ActivityActor } from './activity-log.types';

const i18n = { t: (key: string, params?: Record<string, string | number>) =>
  params === undefined ? key : `${key} ${JSON.stringify(params)}` };

function actor(overrides: Partial<ActivityActor>): ActivityActor {
  return { kind: 'user', id: null, role: null, username: null, ...overrides };
}

describe('activity labels', () => {
  it('labels the actions of the catalog and shows an unknown one as it is', () => {
    expect(activityActionLabel(i18n, 'auth.loginSucceeded')).toBe(
      'ACTIVITY.ACTION.AUTH_LOGIN_SUCCEEDED',
    );
    expect(activityActionLabel(i18n, 'something.new')).toBe('something.new');
  });

  it('labels the categories and the outcomes', () => {
    expect(activityCategoryLabel(i18n, 'security')).toBe('ACTIVITY.CATEGORY.SECURITY');
    expect(activityOutcomeLabel(i18n, 'denied')).toBe('ACTIVITY.OUTCOME.DENIED');
    expect(CATEGORY_TONES.error).toBe('danger');
    expect(OUTCOME_TONES.success).toBe('success');
  });

  it('names a user by user name, then by id, then by role (a hidden actor), then nothing', () => {
    expect(activityActorName(i18n, actor({ username: 'mario', id: '665f1c2e9b1d4a0012ab34ce' }))).toBe(
      'mario',
    );
    expect(activityActorName(i18n, actor({ id: '665f1c2e9b1d4a0012ab34ce' }))).toBe('…ab34ce');
    expect(activityActorName(i18n, actor({ role: 'PSA' }))).toBe('ROLE.PSA');
    expect(activityActorName(i18n, actor({}))).toBe('');
  });

  it('names the actors that are not users', () => {
    expect(activityActorName(i18n, actor({ kind: 'system' }))).toBe('ACTIVITY.ACTOR.SYSTEM');
  });
});
