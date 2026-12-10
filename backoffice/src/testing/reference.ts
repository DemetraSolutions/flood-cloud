import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { GROUP_LOOKUP_KINDS, ReferenceStore } from '../app/core/reference/reference-store';

/** The loose shape of a fake of `ReferenceStore.page`. */
type FakePage = (groupId: string, kind: never, query: never) => Promise<unknown>;

/**
 * A fake of `ReferenceStore.page` that leaves the short lists of the group record (currencies,
 * tax rates, languages, price lists) on the HTTP backend of the test, where the specs of the
 * pages answer them, without the memory of the real store; every other list is answered by `fake`.
 *
 * @param fake What answers the other lists.
 * @returns The function to use as `page`.
 */
export function withGroupLookups<F extends FakePage>(fake: F): F {
  return ((groupId: string, kind: string, query?: unknown) =>
    (GROUP_LOOKUP_KINDS as readonly string[]).includes(kind)
      ? firstValueFrom(
          TestBed.inject(HttpClient).get(
            `/v1/groups/${encodeURIComponent(groupId)}/lookup/${kind}`,
          ),
        )
      : fake(groupId, kind as never, query as never)) as unknown as F;
}

/**
 * Replaces the reads of the real reference store with {@link withGroupLookups} of `fake`.
 *
 * @param fake What answers the lists that are not short lists of the group record.
 * @returns The spy on `ReferenceStore.page`.
 */
export function mockReferencePages(fake: ReferenceStore['page']) {
  return vi
    .spyOn(TestBed.inject(ReferenceStore), 'page')
    .mockImplementation(withGroupLookups(fake));
}
