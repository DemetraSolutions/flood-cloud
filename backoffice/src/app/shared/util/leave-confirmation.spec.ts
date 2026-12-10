import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { confirmLeaveGuard, createLeaveConfirmation } from './leave-confirmation';

describe('confirmLeaveGuard', () => {
  it.each([true, false])('answers what the page answers (%s)', (answer) => {
    const page = { confirmLeave: vi.fn().mockReturnValue(answer) };
    const result = TestBed.runInInjectionContext(() =>
      confirmLeaveGuard(
        page,
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
        {} as RouterStateSnapshot,
      ),
    );
    expect(result).toBe(answer);
    expect(page.confirmLeave).toHaveBeenCalledOnce();
  });
});

describe('createLeaveConfirmation', () => {
  it('is closed until the page asks', () => {
    expect(createLeaveConfirmation().open()).toBe(false);
  });

  it('opens the dialog and leaves when the user confirms; the close that follows changes nothing', async () => {
    const leave = createLeaveConfirmation();
    const answer = leave.ask();
    expect(leave.open()).toBe(true);
    leave.confirm();
    expect(leave.open()).toBe(false);
    // The dialog reports its closing after the confirmation too.
    leave.dismiss();
    expect(await answer).toBe(true);
  });

  it('stays when the dialog is closed without confirming, and can ask again', async () => {
    const leave = createLeaveConfirmation();
    const first = leave.ask();
    leave.dismiss();
    expect(leave.open()).toBe(false);
    expect(await first).toBe(false);

    const second = leave.ask();
    expect(leave.open()).toBe(true);
    leave.confirm();
    expect(await second).toBe(true);
  });

  it('ignores a confirmation or a close while nothing was asked', () => {
    const leave = createLeaveConfirmation();
    leave.confirm();
    leave.dismiss();
    expect(leave.open()).toBe(false);
  });
});
