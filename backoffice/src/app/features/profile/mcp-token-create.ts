import {
  Component,
  computed,
  effect,
  inject,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  FieldTree,
  form,
  FormField,
  maxLength,
  required,
  submit,
  TreeValidationResult,
} from '@angular/forms/signals';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import {
  failureMessage,
  fieldErrorMessage,
  focusFirstError,
  SERVER_ERROR_KIND,
  serverFieldErrors,
} from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Select } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { McpTokensApi } from './mcp-tokens-api';
import {
  CreatedMcpToken,
  DEFAULT_MCP_EXPIRY_DAYS,
  MCP_EXPIRY_DAYS,
  McpExpiryDays,
} from './mcp-tokens.types';

/** Maximum length of the name of a token. */
export const MCP_TOKEN_NAME_MAX = 60;

interface McpTokenModel {
  name: string;
  expiresInDays: string;
  password: string;
  customerTrends: boolean;
}

function blankModel(): McpTokenModel {
  return {
    name: '',
    expiresInDays: String(DEFAULT_MCP_EXPIRY_DAYS),
    password: '',
    customerTrends: false,
  };
}

/**
 * Dialog to create a personal MCP token: name, lifetime and the current password. The password
 * lives only in the form model, cleared whenever the dialog closes; it is never logged or stored.
 * A `422` lands on the fields, a wrong password (`403`) on the password, the policy turned off
 * (`403 FEATURE_DISABLED`) closes the dialog and is reported through `disabled`. On success the
 * secret goes out through `created` and nowhere else.
 */
@Component({
  selector: 'fc-mcp-token-create',
  imports: [Button, Checkbox, Dialog, FormError, FormField, Select, TextField, TPipe],
  templateUrl: './mcp-token-create.html',
  styleUrl: './mcp-token-create.css',
})
export class McpTokenCreate {
  private readonly api = inject(McpTokensApi);
  private readonly i18n = inject(I18nService);
  private readonly session = inject(SessionService);

  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** Emitted with the token (secret included) once created. */
  readonly created = output<CreatedMcpToken>();
  /** Emitted when the server says the security policy does not allow MCP tokens. */
  readonly disabled = output<void>();

  protected readonly model = signal<McpTokenModel>(blankModel());
  protected readonly tokenForm = form(this.model, (path) => {
    required(path.name);
    maxLength(path.name, MCP_TOKEN_NAME_MAX);
    required(path.password);
  });
  protected readonly failure = signal<string | null>(null);
  /** The customer trends can be offered only to a user who can read customers (UI hint; the server decides). */
  protected readonly canCustomerTrends = computed(() => this.session.can('crm:read'));
  protected readonly expiryOptions = computed(() =>
    MCP_EXPIRY_DAYS.map((days) => ({
      value: String(days),
      label: this.i18n.t('MCP_TOKENS.CREATE.DAYS', { days }),
    })),
  );

  constructor() {
    effect(() => {
      if (!this.open()) {
        untracked(() => {
          this.model.set(blankModel());
          this.tokenForm().reset();
          this.failure.set(null);
        });
      }
    });
  }

  protected error(field: FieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    // The dialog can sit inside another form: its submission must not reach that form.
    event.stopPropagation();
    await submit(this.tokenForm, {
      action: async () => {
        this.failure.set(null);
        const value = this.model();
        let result: CreatedMcpToken;
        try {
          result = await this.api.create({
            name: value.name.trim(),
            expiresInDays: Number(value.expiresInDays) as McpExpiryDays,
            password: value.password,
            customerTrends: this.canCustomerTrends() && value.customerTrends,
          });
        } catch (error) {
          return this.reject(error);
        }
        this.open.set(false);
        this.created.emit(result);
        return undefined;
      },
      onInvalid: () => focusFirstError(this.tokenForm),
    });
  }

  private reject(error: unknown): TreeValidationResult {
    if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') {
      const mapped = serverFieldErrors(this.i18n, error, {
        name: this.tokenForm.name,
        expiresInDays: this.tokenForm.expiresInDays,
        password: this.tokenForm.password,
        customerTrends: this.tokenForm.customerTrends,
      });
      if (mapped.unmatched) {
        this.failure.set(this.i18n.t('ERRORS.API.VALIDATION_ERROR'));
      }
      return mapped.errors;
    }
    if (error instanceof ApiError && error.code === 'FEATURE_DISABLED') {
      this.open.set(false);
      this.disabled.emit();
      return undefined;
    }
    if (
      error instanceof ApiError &&
      (error.code === 'FORBIDDEN' || error.code === 'INVALID_CREDENTIALS')
    ) {
      // The server answers the same to a wrong password and to a role that is not allowed.
      return {
        kind: SERVER_ERROR_KIND,
        fieldTree: this.tokenForm.password,
        message: this.i18n.t('MCP_TOKENS.CREATE.PASSWORD_REFUSED'),
      };
    }
    this.failure.set(failureMessage(this.i18n, error));
    return undefined;
  }
}
