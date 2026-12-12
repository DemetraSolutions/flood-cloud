import { ToastService } from '../app/shared/ui/toast/toast.service';
import { TestBed } from '@angular/core/testing';

/** The checkboxes of the rows of a table. */
export function rowBoxes(root: HTMLElement): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]')];
}

/** The "select all" box of the bulk bar (`null` when the bar is not shown). */
export function selectAllBox(root: HTMLElement): HTMLInputElement | null {
  return root.querySelector<HTMLInputElement>('fc-bulk-bar input[type="checkbox"]');
}

/** Checks or unchecks a box the way the user does. */
export function setChecked(box: HTMLInputElement, on = true): void {
  box.checked = on;
  box.dispatchEvent(new Event('change'));
}

/** The text of the status line of the bulk bar (how many are selected). */
export function selectedText(root: HTMLElement): string | undefined {
  return root.querySelector('fc-bulk-bar [role="status"]')?.textContent?.trim();
}

/** A button of the page (outside the open dialogs) by its text. */
export function pageButton(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>('button, a')]
    .filter((b): b is HTMLButtonElement => !b.closest('dialog'))
    .find((b) => b.textContent?.trim() === text);
}

/** A button of the open dialog by its text. */
export function dialogButton(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
    (b) => b.textContent?.trim() === text,
  );
}

/** The text of the open dialog. */
export function dialogText(root: HTMLElement): string {
  return root.querySelector('dialog[open]')!.textContent!;
}

/** The messages of the toasts shown so far. */
export function toastMessages(): string[] {
  return TestBed.inject(ToastService)
    .toasts()
    .map((toast) => toast.message);
}

/** `count` distinct valid ids (24 hex characters). */
export function manyIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => index.toString(16).padStart(24, 'a'));
}
