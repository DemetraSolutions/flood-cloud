import { leaveWarehouse, LeaveConfirm } from './leave-confirm';

describe('LeaveConfirm', () => {
  it('opens the dialog and leaves when the user confirms', async () => {
    const leave = new LeaveConfirm();
    const answer = leave.ask();
    expect(leave.open()).toBe(true);
    leave.leave();
    expect(leave.open()).toBe(false);
    expect(await answer).toBe(true);
  });

  it('stays when the dialog is closed', async () => {
    const leave = new LeaveConfirm();
    const answer = leave.ask();
    leave.stay();
    expect(await answer).toBe(false);
  });

  it('does nothing when nobody asked', () => {
    const leave = new LeaveConfirm();
    leave.stay();
    expect(leave.open()).toBe(false);
  });
});

describe('leaveWarehouse', () => {
  it('asks the page', () => {
    const page = { confirmLeave: vi.fn().mockReturnValue(false) };
    expect(leaveWarehouse(page, null as never, null as never, null as never)).toBe(false);
    expect(page.confirmLeave).toHaveBeenCalled();
  });
});
