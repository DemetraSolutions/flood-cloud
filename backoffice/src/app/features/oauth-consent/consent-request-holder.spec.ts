import { TestBed } from '@angular/core/testing';
import { ConsentRequestHolder, HOLD_MS } from './consent-request-holder';

const ID = `fc_mrq_${'A'.repeat(43)}`;

afterEach(() => vi.useRealTimers());

describe('ConsentRequestHolder', () => {
  it('gives an id back once', () => {
    const holder = TestBed.inject(ConsentRequestHolder);
    holder.hold(ID);
    expect(holder.take()).toBe(ID);
    expect(holder.take()).toBeNull();
  });

  it('ignores a malformed id', () => {
    const holder = TestBed.inject(ConsentRequestHolder);
    holder.hold('nope');
    expect(holder.take()).toBeNull();
  });

  it('forgets an id that is too old', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const holder = TestBed.inject(ConsentRequestHolder);
    holder.hold(ID);
    vi.advanceTimersByTime(HOLD_MS + 1);
    expect(holder.take()).toBeNull();
  });
});
