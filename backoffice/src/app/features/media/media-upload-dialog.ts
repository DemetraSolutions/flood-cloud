import { Component, computed, ElementRef, inject, input, model, output, signal, viewChild } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { Select } from '../../shared/ui/select/select';
import { MediaImage } from '../companies/company.types';
import { checkUpload, MediaApi, UPLOAD_TYPES, uploadErrorMessage } from '../companies/media-upload';
import { createUploadTarget } from './media-companies';

/**
 * Upload of an image to the library of a group, in a dialog: the file (JPEG, PNG or WebP up to
 * 10 MB, checked here only to spare the round trip) and the company it belongs to. Company and
 * store administrators must choose a company (the only one they have is chosen for them);
 * platform administrators, dealers and group administrators may leave the image to the whole
 * group. A stored image is reported with `uploaded` and the dialog closes.
 */
@Component({
  selector: 'fc-media-upload-dialog',
  imports: [Button, Dialog, Select, TPipe],
  templateUrl: './media-upload-dialog.html',
  styleUrl: './media-upload-dialog.css',
})
export class MediaUploadDialog {
  private readonly api = inject(MediaApi);
  private readonly chooser = viewChild.required<ElementRef<HTMLInputElement>>('chooser');
  protected readonly i18n = inject(I18nService);

  /** Group of the library. */
  readonly groupId = input.required<string>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** Emitted with the image the server stored. */
  readonly uploaded = output<MediaImage>();

  protected readonly target = createUploadTarget(
    () => this.groupId(),
    () => undefined,
    () => this.open(),
  );
  protected readonly accept = UPLOAD_TYPES.join(',');
  protected readonly file = signal<File | null>(null);
  protected readonly uploading = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly canSend = computed(() => this.file() !== null && this.target.ready());

  protected onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.item(0) ?? null;
    this.problem.set(null);
    this.file.set(null);
    if (file === null) {
      return;
    }
    const wrong = checkUpload(file);
    if (wrong === null) {
      this.file.set(file);
    } else {
      input.value = '';
      this.problem.set(
        this.i18n.t(wrong === 'type' ? 'COMPANIES.MEDIA.FILE_TYPE' : 'COMPANIES.MEDIA.FILE_SIZE'),
      );
    }
  }

  protected async send(): Promise<void> {
    const file = this.file() as File;
    this.problem.set(null);
    this.uploading.set(true);
    let image: MediaImage;
    try {
      image = await this.api.upload(this.groupId(), file, this.target.companyId());
    } catch (error) {
      this.problem.set(uploadErrorMessage(this.i18n, error));
      return;
    } finally {
      this.uploading.set(false);
    }
    this.chooser().nativeElement.value = '';
    this.file.set(null);
    this.open.set(false);
    this.uploaded.emit(image);
  }
}
