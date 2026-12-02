import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { activateUm } from '../../../testing/um';
import { SessionService } from '../session/session.service';
import { LEGACY_UM_KEY, UM_CLICKS, UM_WINDOW_MS, UmMode } from './um-mode';

function setup(permissions: string[] = ['stats:read']) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
  signIn({ permissions });
  return TestBed.inject(UmMode);
}

function click(mode: UmMode, times: number, from = 0, step = 100): void {
  for (let index = 0; index < times; index++) {
    mode.brandClick(from + index * step);
  }
}

afterEach(() => {
  backend().verify();
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('UmMode', () => {
  it('is off at the start and removes the flag of the earlier version from the tab', () => {
    sessionStorage.setItem(LEGACY_UM_KEY, '1');
    const mode = setup();
    expect(mode.active()).toBe(false);
    expect(sessionStorage.getItem(LEGACY_UM_KEY)).toBeNull();
  });

  describe('the clicks on the name of the application', () => {
    it('ask for the PIN after seven clicks within the window', () => {
      const mode = setup();
      click(mode, UM_CLICKS - 1);
      expect(mode.pinOpen()).toBe(false);
      mode.brandClick(700);
      expect(mode.pinOpen()).toBe(true);
    });

    it('do nothing for a user who cannot read the statistics', () => {
      const mode = setup([]);
      click(mode, UM_CLICKS);
      expect(mode.pinOpen()).toBe(false);
    });

    it('are not counted when further apart than the window, and older ones are forgotten', () => {
      const mode = setup();
      click(mode, UM_CLICKS, 0, UM_WINDOW_MS / 2);
      expect(mode.pinOpen()).toBe(false);
      click(mode, 3, 100_000);
      click(mode, UM_CLICKS - 1, 200_000);
      expect(mode.pinOpen()).toBe(false);
      mode.brandClick(200_800);
      expect(mode.pinOpen()).toBe(true);
    });

    it('use the clock when no time is given', () => {
      vi.spyOn(Date, 'now').mockReturnValue(5_000);
      const mode = setup();
      for (let index = 0; index < UM_CLICKS; index++) {
        mode.brandClick();
      }
      expect(mode.pinOpen()).toBe(true);
    });

    it('ask to turn the mode off with one click while it is on', () => {
      const mode = setup();
      activateUm();
      mode.brandClick(0);
      expect(mode.offOpen()).toBe(true);
      expect(mode.pinOpen()).toBe(false);
    });
  });

  describe('the state', () => {
    it('is on until the end the profile reports, then off by itself', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
      const mode = setup();
      activateUm('2026-11-30T10:00:05.000Z');
      TestBed.tick();
      expect(mode.active()).toBe(true);
      vi.advanceTimersByTime(4_999);
      expect(mode.active()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(mode.active()).toBe(false);
    });

    it('waits again when the end is further than a timer can wait', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
      const mode = setup();
      const far = 2 ** 31 - 1 + 5_000;
      activateUm(new Date(Date.now() + far).toISOString());
      TestBed.tick();
      vi.advanceTimersByTime(2 ** 31 - 1);
      TestBed.tick();
      expect(mode.active()).toBe(true);
      vi.advanceTimersByTime(5_000);
      expect(mode.active()).toBe(false);
    });

    it('is off for an end that is past or that is not a date', () => {
      const mode = setup();
      activateUm('2020-01-01T00:00:00.000Z');
      expect(mode.active()).toBe(false);
      activateUm('not a date');
      expect(mode.active()).toBe(false);
    });

    it('is off after sign-out, whatever the end was', () => {
      const mode = setup();
      activateUm();
      expect(mode.active()).toBe(true);
      TestBed.inject(SessionService).setStatsUmUntil(null);
      expect(mode.active()).toBe(false);
    });
  });

  describe('the requests', () => {
    it('turns the mode on with the PIN, on the end the server answers', async () => {
      const mode = setup();
      const done = mode.activate('1234');
      const request = backend().expectOne(`${API}/v1/me/stats-um`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ pin: '1234' });
      request.flush({ data: { expiresAt: new Date(Date.now() + 60_000).toISOString() } });
      await done;
      expect(mode.active()).toBe(true);
    });

    it('stays off and rethrows when the PIN is refused', async () => {
      const mode = setup();
      const done = mode.activate('0000');
      backend()
        .expectOne(`${API}/v1/me/stats-um`)
        .flush(errorBody('UM_PIN_INVALID'), { status: 403, statusText: 'Forbidden' });
      await expect(done).rejects.toMatchObject({ code: 'UM_PIN_INVALID' });
      expect(mode.active()).toBe(false);
    });

    it('turns the mode off on the server and here', async () => {
      const mode = setup();
      activateUm();
      const done = mode.deactivate();
      const request = backend().expectOne(`${API}/v1/me/stats-um`);
      expect(request.request.method).toBe('DELETE');
      request.flush(null, { status: 204, statusText: 'No Content' });
      await done;
      expect(mode.active()).toBe(false);
    });

    it('stays on when turning it off fails', async () => {
      const mode = setup();
      activateUm();
      const done = mode.deactivate();
      backend()
        .expectOne(`${API}/v1/me/stats-um`)
        .flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await expect(done).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
      expect(mode.active()).toBe(true);
    });

    it('expires locally, without a request, and does nothing when it was off', () => {
      const mode = setup();
      const session = TestBed.inject(SessionService);
      mode.expire();
      const before = session.me();
      mode.expire();
      expect(session.me()).toBe(before);
      activateUm();
      mode.expire();
      expect(mode.active()).toBe(false);
    });

    it('ignores the end of the elevation when nobody is signed in', () => {
      TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
      const session = TestBed.inject(SessionService);
      session.setStatsUmUntil('2030-01-01T00:00:00.000Z');
      expect(session.me()).toBeNull();
    });
  });
});
