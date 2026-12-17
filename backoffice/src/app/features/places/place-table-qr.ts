import { httpResource } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { QrCode } from '../../shared/qr/qr-code';
import { MAX_QR_BYTES } from '../../shared/qr/qr-encoder';
import { qrSvgMarkup } from '../../shared/qr/qr-svg';
import { Button } from '../../shared/ui/button/button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PasswordDialog } from '../../shared/ui/password-dialog/password-dialog';
import { QuickHelpButton } from '../../shared/ui/quick-help/quick-help';
import { Select } from '../../shared/ui/select/select';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { apiErrorOf } from '../profile/sessions';
import { placeRoute } from './place.types';
import { PlaceState } from './place-state';
import { TableQrApi } from './table-qr-api';
import { qrFileName, TABLE_QR_LIMITS, TableQrPage, TableQrRow } from './table-qr.types';

/** Name of the class that marks the sheet to print: the print rules of the shell hide everything else. */
const PRINTING_CLASS = 'qr-printing';

/**
 * "QR dei tavoli" of the tables settings of a place: the mode of the place (fixed, variable or off)
 * and, in fixed mode, the fixed codes of the tables with their preview, the SVG download, the
 * printable sheet and the reprint of one table; the key can be made and replaced (with the password
 * again). Only the URLs of the codes come from the server: the key and its identifier never do.
 * Rotating needs the manage permission and the role PSA or SA, and a fixed-mode place whose key was once given to a till is
 * advised to rotate it.
 */
@Component({
  selector: 'fc-place-table-qr',
  imports: [
    Button,
    ConfirmDialog,
    CursorPaginator,
    ErrorState,
    PasswordDialog,
    QrCode,
    QuickHelpButton,
    RouterLink,
    Select,
    TPipe,
  ],
  templateUrl: './place-table-qr.html',
  styleUrl: './place-table-qr.css',
})
export class PlaceTableQr {
  protected readonly state = inject(PlaceState);
  private readonly api = inject(TableQrApi);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  protected readonly i18n = inject(I18nService);

  protected readonly roomId = signal('');
  protected readonly limit = signal(50);
  protected readonly limits = TABLE_QR_LIMITS;
  /** Cursor of the page shown and the cursors of the pages before it. */
  protected readonly cursor = signal<string | null>(null);
  private readonly previous = signal<readonly (string | null)[]>([]);
  protected readonly hasPrevious = computed(() => this.previous().length > 0);

  private readonly resource = httpResource<TableQrPage>(() => {
    const params: Record<string, string> = { limit: String(this.limit()) };
    if (this.roomId() !== '') {
      params['roomId'] = this.roomId();
    }
    const cursor = this.cursor();
    if (cursor !== null) {
      params['cursor'] = cursor;
    }
    return {
      url: `${this.api.url(this.state.groupId(), this.state.placeId() as string)}/tables`,
      params,
    };
  });

  protected readonly info = computed(() => this.resource.value()?.data ?? null);
  protected readonly next = computed(() => this.resource.value()?.page.next ?? null);
  protected readonly loadError = computed(() => apiErrorOf(this.resource.error()));
  protected readonly errorKey = computed(() => {
    const error = this.loadError() as ApiError;
    return error.status === 503 ? 'PLACES.TABLE_QR.UNAVAILABLE' : apiErrorMessageKey(error);
  });
  protected readonly loading = this.resource.isLoading;
  protected readonly canManage = computed(() => this.session.can('tableCodes:manage'));
  /** Rotating is for the platform administrator and the group administrator (the server refuses a dealer with 403). */
  protected readonly canRotate = computed(() => {
    const role = this.session.me()?.role;
    return this.canManage() && (role === 'PSA' || role === 'SA');
  });

  /** The rooms of the place the list can be narrowed to. */
  protected readonly roomOptions = computed(() =>
    this.state.baseline().rooms.items.map((room) => ({ value: room.id, label: room.name })),
  );

  protected readonly busy = signal(false);
  protected readonly regenerating = signal<TableQrRow | null>(null);
  protected readonly regenerateOpen = signal(false);
  protected readonly rotateConfirmOpen = signal(false);
  protected readonly rotateOpen = signal(false);
  protected readonly rotateError = signal<string | null>(null);
  protected readonly rotateFailure = signal<string | null>(null);
  /** Set when the till could not be told of a change: it must be told by hand. */
  protected readonly storeWarning = signal(false);
  /** Whether the sheet to print is drawn (only while printing). */
  protected readonly sheetOpen = signal(false);

  /** The page to show again, from the first one. */
  protected reload(): void {
    this.resource.reload();
  }

  protected onRoom(value: string): void {
    this.roomId.set(value);
    this.resetPaging();
  }

  protected onLimit(value: number): void {
    this.limit.set(value);
    this.resetPaging();
  }

  protected goNext(cursor: string): void {
    this.previous.update((stack) => [...stack, this.cursor()]);
    this.cursor.set(cursor);
  }

  protected goPrevious(): void {
    const stack = this.previous();
    this.cursor.set(stack[stack.length - 1]);
    this.previous.set(stack.slice(0, -1));
  }

  private resetPaging(): void {
    this.cursor.set(null);
    this.previous.set([]);
  }

  /** A date and time as the user reads them. */
  protected when(value: string): string {
    return formatDate(value, this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }

  /** Link to the Flood Pay settings of the place (the integrations tab). */
  protected integrationsLink(): string[] {
    return [...placeRoute(this.state.groupId(), this.state.placeId() as string), 'integrations'];
  }

  protected label(row: TableQrRow): string {
    return this.i18n.t('PLACES.TABLE_QR.QR_LABEL', { room: row.roomName, table: row.tableName });
  }

  /** Makes the key so that the fixed codes exist. */
  protected async activate(): Promise<void> {
    await this.act(
      () => this.api.createKey(this.state.groupId(), this.state.placeId() as string),
      'PLACES.TABLE_QR.ACTIVATED',
    );
  }

  /** Downloads the SVG of one table, built from the matrix of the code. */
  protected download(row: TableQrRow): void {
    const svg = qrSvgMarkup(row.url as string);
    if (svg === null) {
      this.toast.error(this.i18n.t('QR.ERROR.TOO_LONG', { max: MAX_QR_BYTES }));
      return;
    }
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = qrFileName(row);
    link.click();
    // Some browsers read the object URL after the click: release it later.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  /** Draws the sheet of the tables shown and opens the print dialog; the sheet goes away after printing. */
  protected print(): void {
    this.sheetOpen.set(true);
    afterNextRender(
      () => {
        const sheet = document.querySelector('.sheet');
        sheet?.classList.add(PRINTING_CLASS);
        window.addEventListener(
          'afterprint',
          () => {
            sheet?.classList.remove(PRINTING_CLASS);
            this.sheetOpen.set(false);
          },
          { once: true },
        );
        window.print();
      },
      { injector: this.injector },
    );
  }

  protected askRegenerate(row: TableQrRow): void {
    this.regenerating.set(row);
    this.regenerateOpen.set(true);
  }

  protected async confirmRegenerate(): Promise<void> {
    const row = this.regenerating() as TableQrRow;
    const result = await this.act(
      () => this.api.regenerate(this.state.groupId(), this.state.placeId() as string, row.tableId),
      'PLACES.TABLE_QR.REGENERATED',
    );
    this.regenerateOpen.set(false);
    this.warnIfNotTold(result?.storeNotified);
  }

  protected askRotate(): void {
    this.rotateConfirmOpen.set(true);
  }

  protected continueRotate(): void {
    this.rotateConfirmOpen.set(false);
    this.rotateError.set(null);
    this.rotateFailure.set(null);
    this.rotateOpen.set(true);
  }

  protected async confirmRotate(password: string): Promise<void> {
    this.busy.set(true);
    this.rotateError.set(null);
    this.rotateFailure.set(null);
    try {
      const result = await this.api.rotateKey(
        this.state.groupId(),
        this.state.placeId() as string,
        password,
      );
      this.rotateOpen.set(false);
      this.toast.success(this.i18n.t('PLACES.TABLE_QR.ROTATED'));
      this.warnIfNotTold(result.storeNotified);
      this.resetPaging();
      this.resource.reload();
    } catch (error) {
      const message = this.failure(error);
      if (error instanceof ApiError && error.code === 'FORBIDDEN') {
        this.rotateError.set(message);
      } else {
        this.rotateFailure.set(message);
      }
    } finally {
      this.busy.set(false);
    }
  }

  private warnIfNotTold(notified: boolean | undefined): void {
    if (notified === false) {
      this.storeWarning.set(true);
    }
  }

  /** Runs a write, tells the outcome and reads the page again; `null` when it failed. */
  private async act<T>(run: () => Promise<T>, done: string): Promise<T | null> {
    this.busy.set(true);
    try {
      const result = await run();
      this.toast.success(this.i18n.t(done));
      this.resource.reload();
      return result;
    } catch (error) {
      this.toast.error(this.failure(error));
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  /** The words for a refusal: the conflicts of this feature have their own. */
  private failure(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.status === 503) {
        return this.i18n.t('PLACES.TABLE_QR.UNAVAILABLE');
      }
      if (error.code === 'CONFLICT') {
        const issue = error.details[0]?.issue;
        if (issue === 'incorrect') {
          return this.i18n.t('PLACES.TABLE_QR.ERROR_MODE');
        }
        if (issue === 'tooMany') {
          return this.i18n.t('PLACES.TABLE_QR.ERROR_TOO_MANY');
        }
      }
    }
    return failureMessage(this.i18n, error);
  }
}
