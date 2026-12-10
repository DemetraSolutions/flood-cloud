import { Signal, signal } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';

/** A page that may hold the user back when it has unsaved changes. */
export interface ConfirmsLeave {
  /**
   * Asked when the user leaves the page.
   *
   * @returns `true` to leave, `false` to stay; a promise while the user is deciding.
   */
  confirmLeave(): boolean | Promise<boolean>;
}

/**
 * Route guard of the pages with a form: leaving with unsaved changes asks the user to confirm
 * (the page owns the dialog and answers through {@link ConfirmsLeave.confirmLeave}).
 */
export const confirmLeaveGuard: CanDeactivateFn<ConfirmsLeave> = (page) => page.confirmLeave();

/** The state of the "leave without saving?" dialog of a page. */
export interface LeaveConfirmation {
  /** Whether the dialog is open. */
  readonly open: Signal<boolean>;
  /**
   * Opens the dialog and waits for the user.
   *
   * @returns `true` when the user confirms, `false` when the dialog is closed otherwise.
   */
  ask(): Promise<boolean>;
  /** The user confirmed: leave, and close the dialog. */
  confirm(): void;
  /** The dialog was closed without confirming: stay. Does nothing after {@link confirm}. */
  dismiss(): void;
}

/**
 * Creates the state of the dialog that confirms leaving a page with unsaved changes. The page
 * decides when there is something to lose and binds the dialog to the state.
 *
 * @example
 * protected readonly leave = createLeaveConfirmation();
 *
 * confirmLeave(): boolean | Promise<boolean> {
 *   return this.unsaved() ? this.leave.ask() : true;
 * }
 * // <fc-confirm-dialog [open]="leave.open()" (openChange)="leave.dismiss()" (confirmed)="leave.confirm()" />
 */
export function createLeaveConfirmation(): LeaveConfirmation {
  const open = signal(false);
  let pending: ((leave: boolean) => void) | null = null;
  const settle = (leave: boolean): void => {
    pending?.(leave);
    pending = null;
  };
  return {
    open: open.asReadonly(),
    ask() {
      open.set(true);
      return new Promise<boolean>((resolve) => {
        pending = resolve;
      });
    },
    confirm() {
      settle(true);
      open.set(false);
    },
    dismiss() {
      open.set(false);
      settle(false);
    },
  };
}
