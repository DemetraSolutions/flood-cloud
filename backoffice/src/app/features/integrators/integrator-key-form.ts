import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { form, FormField, ReadonlyFieldTree, required, submit, validate } from '@angular/forms/signals';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { fieldErrorMessage, focusFirstError } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Icon } from '../../shared/ui/icon/icon';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { TextField } from '../../shared/ui/text-field/text-field';
import { integratorEditorErrors } from './integrator-errors';
import { keyDayIssue, keyExpiry, parsePublicJwk, PublicJwk } from './integrator.types';

const FIELDS = ['jwk', 'expiresAt', 'password'] as const;

interface KeyModel {
  jwk: string;
  expiresOn: string;
  password: string;
}

/**
 * Form to add a public key to an integrator, in a dialog: the JSON Web Key pasted, the day it
 * expires (two years at most) and the current password. Only a public P-256 key is accepted; one
 * with a private member (`d` and the like) is refused here with a clear message and never sent.
 * Of the pasted key only `kty`, `crv`, `x` and `y` are sent. The server chooses the `kid`.
 */
@Component({
  selector: 'fc-integrator-key-form',
  imports: [Button, FormError, FormField, Icon, Textarea, TextField, TPipe],
  templateUrl: './integrator-key-form.html',
  styleUrl: './integrator-form.css',
})
export class IntegratorKeyForm {
  private readonly i18n = inject(I18nService);

  /** Error of the last save. */
  readonly error = input<ApiError | null>(null);
  /** A save is in progress. */
  readonly busy = input(false);
  /** The body of the request. */
  readonly save = output<Record<string, unknown>>();
  /** The user gave up. */
  readonly cancelled = output<void>();

  protected readonly model = signal<KeyModel>({ jwk: '', expiresOn: '', password: '' });
  protected readonly keyForm = form(this.model, (path) => {
    validate(path.jwk, ({ value }) => ('problem' in parsePublicJwk(value()) ? { kind: 'jwk' } : undefined));
    validate(path.expiresOn, ({ value }) => {
      const kind = keyDayIssue(value(), new Date());
      return kind === undefined ? undefined : { kind };
    });
    required(path.password);
  });

  protected readonly errors = computed(() =>
    integratorEditorErrors(this.i18n, this.error(), FIELDS, {
      'jwk.taken': 'INTEGRATORS.KEY.ERROR.TAKEN',
      'jwk.tooMany': 'INTEGRATORS.KEY.ERROR.TOO_MANY',
      'jwk.incorrect': 'INTEGRATORS.KEY.ERROR.INCORRECT',
    }),
  );
  /** Message under the key: what is wrong with the paste, or what the server said. */
  protected readonly jwkMessage = computed(() => {
    const parsed = parsePublicJwk(this.model().jwk);
    const own =
      this.keyForm.jwk().touched() && 'problem' in parsed
        ? this.i18n.t(`INTEGRATORS.KEY.JWK_ERROR.${parsed.problem.toUpperCase()}`)
        : null;
    return own ?? this.errors().fields['jwk'] ?? null;
  });
  /** A private key was pasted and has been wiped from the field: the warning stays until something else is pasted. */
  protected readonly privateRefused = signal(false);

  constructor() {
    // A private key must not stay in the page: wipe it as soon as it is recognised, keep the warning.
    effect(() => {
      const jwk = this.model().jwk;
      const parsed = parsePublicJwk(jwk);
      if ('problem' in parsed && parsed.problem === 'private') {
        this.privateRefused.set(true);
        // Wiped right after the render that showed it: cleared inside the same render the field
        // would keep on screen what the user pasted.
        queueMicrotask(() => this.model.update((m) => ({ ...m, jwk: '' })));
      } else if (jwk !== '') {
        this.privateRefused.set(false);
      }
    });
    // After a wrong password the next attempt starts from an empty field.
    effect(() => {
      if (this.error()?.code === 'FORBIDDEN') {
        this.model.update((m) => ({ ...m, password: '' }));
      }
    });
  }

  protected message(field: ReadonlyFieldTree<unknown>, name: (typeof FIELDS)[number]): string | null {
    const server = this.errors().fields[name] ?? null;
    const own = fieldErrorMessage(this.i18n, field());
    // The password is wiped after a wrong one: the refusal must not be hidden by "required".
    return name === 'password' ? (server ?? own) : (own ?? server);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    // The dialog can sit inside another form: its submission must not reach that form.
    event.stopPropagation();
    await submit(this.keyForm, {
      action: async () => {
        // The validator above lets only a public key through.
        const { jwk } = parsePublicJwk(this.model().jwk) as { jwk: PublicJwk };
        this.save.emit({
          jwk,
          expiresAt: keyExpiry(this.model().expiresOn),
          password: this.model().password,
        });
        return undefined;
      },
      onInvalid: () => focusFirstError(this.keyForm),
    });
  }
}
