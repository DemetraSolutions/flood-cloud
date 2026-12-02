import { Component, computed, inject, signal } from '@angular/core';
import { form, FormField, pattern, required, submit } from '@angular/forms/signals';
import { ApiError } from '../api/api-error';
import { formatDate } from '../i18n/format';
import { I18nService } from '../i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../i18n/language';
import { TPipe } from '../i18n/t-pipe';
import { PIN_PATTERN } from '../users/pin';
import { failureMessage, fieldErrorMessage, focusFirstError } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { TextField } from '../../shared/ui/text-field/text-field';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { UmMode } from './um-mode';

/**
 * The two dialogs of the elevated mode, kept by the shell: the one that asks for the PIN (Signal
 * Forms: 3 to 6 digits in a numeric password field) and the one that asks to turn the mode off.
 * Their wording is neutral on purpose ("advanced mode"): the function is meant to pass unnoticed.
 * The PIN lives only in the form, which is emptied when the dialog closes and after a refusal; it
 * is never logged or stored. A wrong PIN is answered in the dialog; after too many attempts the
 * dialog says until what time the server blocks them.
 */
@Component({
  selector: 'fc-um-dialogs',
  imports: [Button, ConfirmDialog, Dialog, FormError, FormField, TextField, TPipe],
  templateUrl: './um-dialogs.html',
})
export class UmDialogs {
  protected readonly um = inject(UmMode);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);

  protected readonly model = signal({ pin: '' });
  protected readonly pinForm = form(this.model, (path) => {
    required(path.pin);
    pattern(path.pin, PIN_PATTERN);
  });
  protected readonly failure = signal<string | null>(null);
  protected readonly submitting = computed(() => this.pinForm().submitting());
  protected readonly turningOff = signal(false);

  protected pinError(): string | null {
    return fieldErrorMessage(this.i18n, this.pinForm.pin());
  }

  /** The PIN dialog closed, whatever the reason: nothing typed survives it. */
  protected reset(): void {
    this.model.set({ pin: '' });
    this.pinForm().reset();
    this.failure.set(null);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    // The dialog can sit inside another form: its submission must not reach that form.
    event.stopPropagation();
    await submit(this.pinForm, {
      action: async () => {
        this.failure.set(null);
        try {
          await this.um.activate(this.model().pin);
          this.um.pinOpen.set(false);
        } catch (error) {
          this.failure.set(this.messageFor(error));
          this.model.set({ pin: '' });
          this.pinForm().reset();
        }
        return undefined;
      },
      onInvalid: () => focusFirstError(this.pinForm),
    });
  }

  protected async turnOff(): Promise<void> {
    this.turningOff.set(true);
    try {
      await this.um.deactivate();
    } catch (error) {
      this.toast.error(failureMessage(this.i18n, error));
    } finally {
      this.turningOff.set(false);
      this.um.offOpen.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError && error.code === 'UM_PIN_INVALID') {
      return this.i18n.t('UM.PIN.INVALID');
    }
    if (
      error instanceof ApiError &&
      error.code === 'RATE_LIMITED' &&
      error.retryAfterSeconds !== null
    ) {
      const until = Date.now() + error.retryAfterSeconds * 1000;
      const time = formatDate(until, this.i18n.language() ?? DEFAULT_LANGUAGE, {
        timeStyle: 'short',
      });
      return this.i18n.t('UM.PIN.LOCKED', { time });
    }
    return failureMessage(this.i18n, error);
  }
}
