import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { consentEntry } from './consent-entry';
import { ConsentRequestHolder } from './consent-request-holder';

const ID = `fc_mrq_${'B'.repeat(43)}`;

function run(fragment: string | null) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  const router = TestBed.inject(Router);
  vi.spyOn(router, 'getCurrentNavigation').mockReturnValue(
    fragment === undefined
      ? null
      : ({
          extractedUrl: router.parseUrl(`/oauth/consent${fragment === null ? '' : `#${fragment}`}`),
        } as never),
  );
  return { router, holder: TestBed.inject(ConsentRequestHolder) };
}

const guard = () => TestBed.runInInjectionContext(() => consentEntry({} as never, [], {} as never));

describe('consentEntry', () => {
  it('keeps the id in memory and sends an anonymous visitor to the login without it in the URL', () => {
    const { router, holder } = run(`request=${ID}`);
    const result = guard();
    expect(router.serializeUrl(result as never)).toBe('/login?returnUrl=%2Foauth%2Fconsent');
    expect(holder.take()).toBe(ID);
  });

  it('keeps the id and lets the page match for a signed-in user', () => {
    const { holder } = run(`request=${ID}`);
    signIn({ role: 'SA' });
    expect(guard()).toBe(false);
    expect(holder.take()).toBe(ID);
  });

  it('holds nothing without a fragment or a request in it', () => {
    const { holder } = run(null);
    guard();
    expect(holder.take()).toBeNull();
  });

  it('ignores a fragment without a request', () => {
    const { holder } = run('other=1');
    guard();
    expect(holder.take()).toBeNull();
  });

  it('works outside a navigation too', () => {
    const { holder } = run(undefined as never);
    guard();
    expect(holder.take()).toBeNull();
  });
});
