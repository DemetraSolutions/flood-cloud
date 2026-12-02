import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { signIn } from '../../../testing/session';
import { GroupContext } from '../../core/groups/group-context';
import { StatsFilters } from '../stats/stats-filters';
import { HomeStatsFilters } from './home-stats-filters';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL_GROUP = '665f1c2e9b1d4a0012ab34a2';

@Component({ providers: [HomeStatsFilters], template: '' })
class Host {
  readonly filters = inject(HomeStatsFilters);
}

async function open(url: string) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: '', component: Host },
        { path: 'groups/:groupId', component: Host },
      ]),
    ],
  });
  signIn({ groupId: GROUP });
  const harness = await RouterTestingHarness.create();
  return (await harness.navigateByUrl(url, Host)).filters;
}

describe('HomeStatsFilters', () => {
  it('is a StatsFilters about the working group when the URL names none', async () => {
    const filters = await open('/');
    expect(filters).toBeInstanceOf(StatsFilters);
    expect(filters.groupId()).toBe(TestBed.inject(GroupContext).groupId());
    expect(filters.groupId()).toBe(GROUP);
  });

  it('keeps the group of the URL when there is one', async () => {
    expect((await open(`/groups/${URL_GROUP}`)).groupId()).toBe(URL_GROUP);
  });
});
