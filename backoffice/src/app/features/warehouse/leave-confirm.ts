import { CanDeactivateFn } from '@angular/router';
import { signal } from '@angular/core';

/** A page that asks the user before it is left with unsaved work (the route guard {@link leaveWarehouse} calls it). */
export interface LeaveAware {
  /**
   * Asked by the route guard when the user leaves the page.
   *
   * @returns `true` to leave, `false` to stay (possibly after the user answered a dialog).
   */
  confirmLeave(): boolean | Promise<boolean>;
}

/** Route guard of the warehouse pages with a form: leaving with unsaved work asks the user to confirm (the page owns the dialog). */
export const leaveWarehouse: CanDeactivateFn<LeaveAware> = (page) => page.confirmLeave();

/**
 * The question "leave without saving?" of a page: the page shows `fc-confirm-dialog` bound to {@link LeaveConfirm.open}
 * and calls {@link LeaveConfirm.ask} from its `confirmLeave`; the answer resolves the promise the guard waits for.
 */
export class LeaveConfirm {
  /** Whether the dialog is open. */
  readonly open = signal(false);
  private pending: ((leave: boolean) => void) | null = null;

  /**
   * Opens the dialog.
   *
   * @returns What the user decides: `true` to leave, `false` to stay.
   */
  ask(): Promise<boolean> {
    this.open.set(true);
    return new Promise<boolean>((resolve) => {
      this.pending = resolve;
    });
  }

  /** The user confirmed: leave. */
  leave(): void {
    this.settle(true);
  }

  /** The dialog was closed without confirming: stay. */
  stay(): void {
    this.settle(false);
  }

  private settle(leave: boolean): void {
    this.open.set(false);
    this.pending?.(leave);
    this.pending = null;
  }
}
