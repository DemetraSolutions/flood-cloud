import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { issueMessageKey } from '../../../core/api/field-issues';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Button } from '../button/button';
import { Dialog } from '../dialog/dialog';
import { FormError } from '../form-error/form-error';
import { TextField } from '../text-field/text-field';
import { uniqueId } from '../unique-id';

/**
 * Confirmation of an action that gives or takes away access, asking again the current password
 * of the user (a stolen session must not be enough). The password lives only in this component,
 * is handed to the caller with `confirmed` and is cleared whenever the dialog closes; it is never
 * logged or stored. The caller runs the request and shows a refusal with `error` (under the
 * password) or `failure` (for the whole form); the dialog stays open until the caller closes it.
 * With `passwordRequired` off it is a plain confirmation and emits an empty text.
 */
@Component({
  selector: 'fc-password-dialog',
  imports: [Button, Dialog, FormError, TextField, TPipe],
  templateUrl: './password-dialog.html',
})
export class PasswordDialog {
  private readonly i18n = inject(I18nService);

  /** Title of the dialog. */
  readonly heading = input.required<string>();
  /** What will happen (already translated). */
  readonly message = input.required<string>();
  /** Label of the confirm button. */
  readonly confirmLabel = input.required<string>();
  /** Whether the action is destructive (red button). */
  readonly danger = input(false);
  /** The request is running. */
  readonly busy = input(false);
  /** Whether the password is asked at all. */
  readonly passwordRequired = input(true);
  /** Message under the password (a wrong password), `null` when none. */
  readonly error = input<string | null>(null);
  /** Message for the whole dialog (any other failure), `null` when none. */
  readonly failure = input<string | null>(null);
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The user confirmed: the password typed (empty when none is asked). */
  readonly confirmed = output<string>();

  protected readonly formId = uniqueId('fc-password-dialog');
  protected readonly password = signal('');
  private readonly submitted = signal(false);
  protected readonly passwordError = computed(() =>
    this.error() ??
    (this.submitted() && this.password() === ''
      ? this.i18n.t(issueMessageKey('required'))
      : null),
  );

  constructor() {
    effect(() => {
      if (!this.open()) {
        untracked(() => {
          this.password.set('');
          this.submitted.set(false);
        });
      }
    });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    // The dialog can sit inside another form: its submission must not reach that form.
    event.stopPropagation();
    this.submitted.set(true);
    if (this.passwordRequired() && this.password() === '') {
      return;
    }
    this.confirmed.emit(this.password());
  }
}
