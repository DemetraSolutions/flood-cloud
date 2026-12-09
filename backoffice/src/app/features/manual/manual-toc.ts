import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TPipe } from '../../core/i18n/t-pipe';
import { ManualService } from './manual.service';
import { ManualSectionMeta } from './manual.types';

/** "In questa pagina": the visible sections of the chapter (levels 2 and 3), each linking to its place in the page. */
@Component({
  selector: 'fc-manual-toc',
  imports: [RouterLink, TPipe],
  templateUrl: './manual-toc.html',
  styleUrl: './manual-toc.css',
})
export class ManualToc {
  protected readonly manual = inject(ManualService);

  /** The sections to list. */
  readonly sections = input.required<readonly ManualSectionMeta[]>();
}
