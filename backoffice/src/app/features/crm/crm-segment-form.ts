import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import {
  form,
  FormField,
  ReadonlyFieldTree,
  submit,
  TreeValidationResult,
  validate,
} from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage, fieldErrorMessage, focusFirstError } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { TextField } from '../../shared/ui/text-field/text-field';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { isStale } from '../companies/company-errors';
import { apiErrorOf } from '../profile/sessions';
import { StatsFilters } from '../stats/stats-filters';
import { CrmConditionEditor } from './crm-condition-editor';
import { draftIssues, draftOf, emptyFilter, filterOf, FilterDraft } from './crm-condition-model';
import { CrmDefinitions } from './crm-definitions';
import { CRM_LIMITS, CrmPreview, CrmSegmentDefinition, Versioned } from './crm-definitions.types';
import { crmFormProblems } from './crm-form-errors';
import { LinkButton } from '../../shared/ui/button/link-button';
import { StatsGuide } from '../stats/stats-guide';

/** The form of a segment as the user fills it. */
interface SegmentModel {
  name: string;
  description: string;
}

function toModel(segment: CrmSegmentDefinition | null): SegmentModel {
  return { name: segment?.name ?? '', description: segment?.description ?? '' };
}

/**
 * The form of a saved segment (`groups/:groupId/crm/segments/new` and `…/segments/:segmentId`),
 * for the group administrator (`crm:manage`): name, description and the filter, written in the
 * shared condition editor (a segment may also use the RFM segment, the margin when the user
 * reads it, and conditions on tags). "Anteprima" counts the customers the filter finds today
 * with a sample of 20 and writes nothing. Saves, versions, `422`s and deletion work as in the
 * tag form; a segment is never stored on the customers.
 */
@Component({
  selector: 'fc-crm-segment-form',
  imports: [
    ActionBar,
    LinkButton,
    Button,
    ConfirmDialog,
    CrmConditionEditor,
    ErrorState,
    FormError,
    FormField,
    RouterLink,
    StatsGuide,
    Textarea,
    TextField,
    TPipe,
  ],
  templateUrl: './crm-segment-form.html',
  styleUrl: './crm-tag-form.css',
})
export class CrmSegmentForm {
  protected readonly definitions = inject(CrmDefinitions);
  protected readonly filters = inject(StatsFilters);
  protected readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly key = new IdempotencyKey();

  /** The segment of the route; none on the page of a new segment. */
  readonly segmentId = input<string>();

  protected readonly limits = CRM_LIMITS;
  protected readonly isNew = computed(() => this.segmentId() === undefined);
  protected readonly groupId = computed(() => this.filters.groupId() as string);
  protected readonly listRoute = computed(() => ['/groups', this.groupId(), 'crm', 'segments']);

  private readonly loaded = resource({
    params: () => {
      const id = this.segmentId();
      return id === undefined ? undefined : { groupId: this.filters.groupId(), id };
    },
    loader: ({ params }) => this.definitions.readSegment(params.id),
  });
  private readonly saved = linkedSignal<
    Versioned<CrmSegmentDefinition> | undefined,
    Versioned<CrmSegmentDefinition> | null
  >({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (value) => value ?? null,
  });
  protected readonly segment = computed(() => this.saved()?.item ?? null);
  protected readonly loading = computed(
    () => (!this.isNew() && this.loaded.isLoading()) || this.definitions.catalog() === null,
  );
  protected readonly loadFailure = computed(() => {
    const error = this.loaded.error() ?? this.definitions.error();
    if (error === undefined || error === null) {
      return null;
    }
    const known = apiErrorOf(error);
    return {
      message: this.i18n.t(known === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(known)),
      requestId: known?.requestId ?? null,
    };
  });

  protected readonly model = linkedSignal<SegmentModel>(() => toModel(this.segment()));
  protected readonly filterDraft = linkedSignal<FilterDraft | null>(() => {
    const catalog = this.definitions.catalog();
    const segment = this.segment();
    if (segment !== null) {
      return draftOf(segment.filter);
    }
    return catalog === null ? null : emptyFilter(catalog, 'segment');
  });
  protected readonly segmentForm = form(this.model, (path) => {
    validate(path.name, ({ value }) => {
      const text = value().trim();
      if (text === '') {
        return { kind: 'required' };
      }
      return text.length > CRM_LIMITS.segmentName ? { kind: 'maxLength' } : undefined;
    });
    validate(path.description, ({ value }) =>
      value().trim().length > CRM_LIMITS.description ? { kind: 'maxLength' } : undefined,
    );
  });

  private readonly attempted = signal(false);
  private readonly serverFilterIssues = signal<Readonly<Record<string, string>>>({});
  protected readonly conditionIssues = computed<Readonly<Record<string, string>>>(() => {
    const catalog = this.definitions.catalog();
    const draft = this.filterDraft();
    const local =
      this.attempted() && catalog !== null && draft !== null
        ? Object.fromEntries(
            Object.entries(draftIssues(draft, catalog, 'segment')).map(([path, issue]) => [
              path,
              this.i18n.t(issueMessageKey(issue)),
            ]),
          )
        : {};
    return { ...local, ...this.serverFilterIssues() };
  });

  protected readonly failure = signal<string | null>(null);
  protected readonly stale = signal(false);
  protected readonly submitting = computed(() => this.segmentForm().submitting());

  protected readonly previewing = signal(false);
  protected readonly preview = linkedSignal<unknown, CrmPreview | null>({
    source: () => JSON.stringify(this.filterDraft()),
    computation: () => null,
  });
  protected readonly previewFailure = signal<string | null>(null);

  protected readonly deleteOpen = signal(false);
  protected readonly busy = signal(false);

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected reload(): void {
    this.stale.set(false);
    this.failure.set(null);
    this.loaded.reload();
    this.definitions.reload();
  }

  private filter() {
    const catalog = this.definitions.catalog();
    const draft = this.filterDraft();
    if (
      catalog === null ||
      draft === null ||
      Object.keys(draftIssues(draft, catalog, 'segment')).length > 0
    ) {
      return null;
    }
    return filterOf(draft, catalog);
  }

  private body(filter: object): Record<string, unknown> {
    const model = this.model();
    const description = model.description.trim();
    const current = this.segment();
    if (current === null) {
      return {
        name: model.name.trim(),
        ...(description === '' ? {} : { description }),
        filter,
      };
    }
    const changes: Record<string, unknown> = {};
    if (model.name.trim() !== current.name) {
      changes['name'] = model.name.trim();
    }
    if (description !== (current.description ?? '')) {
      changes['description'] = description === '' ? null : description;
    }
    if (JSON.stringify(filter) !== JSON.stringify(current.filter)) {
      changes['filter'] = filter;
    }
    return changes;
  }

  protected async onPreview(): Promise<void> {
    const filter = this.filter();
    if (filter === null) {
      this.attempted.set(true);
      return;
    }
    this.previewing.set(true);
    this.previewFailure.set(null);
    try {
      this.preview.set(await this.definitions.previewSegment(filter));
    } catch (error) {
      this.previewFailure.set(failureMessage(this.i18n, error));
    } finally {
      this.previewing.set(false);
    }
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.attempted.set(true);
    this.serverFilterIssues.set({});
    await submit(this.segmentForm, {
      action: async () => {
        const filter = this.filter();
        if (filter === null) {
          this.failure.set(this.i18n.t('CRM.SEGMENTS.CONDITIONS_INVALID'));
          return undefined;
        }
        this.failure.set(null);
        this.stale.set(false);
        const wasNew = this.isNew();
        const body = this.body(filter);
        if (!wasNew && Object.keys(body).length === 0) {
          return undefined;
        }
        let result: Versioned<CrmSegmentDefinition>;
        try {
          result = wasNew
            ? await this.definitions.createSegment(body, this.key.forBody(body))
            : await this.definitions.updateSegment(
                this.segmentId() as string,
                body,
                this.saved()!.etag,
              );
        } catch (error) {
          return this.reject(error);
        }
        this.key.reset();
        this.saved.set(result);
        this.definitions.reloadSegments();
        this.toast.success(this.i18n.t(wasNew ? 'CRM.SEGMENTS.CREATED' : 'CRM.SEGMENTS.SAVED'));
        await this.router.navigate(this.listRoute());
        return undefined;
      },
      onInvalid: () =>
        afterNextRender(() => focusFirstError(this.segmentForm), { injector: this.injector }),
    });
  }

  protected async remove(): Promise<void> {
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.definitions.deleteSegment(this.segmentId() as string, this.saved()!.etag);
    } catch (error) {
      this.failure.set(
        isStale(error) ? this.i18n.t('CRM.SEGMENTS.STALE') : failureMessage(this.i18n, error),
      );
      this.stale.set(isStale(error));
      this.busy.set(false);
      this.deleteOpen.set(false);
      return;
    }
    this.busy.set(false);
    this.deleteOpen.set(false);
    this.definitions.reloadSegments();
    this.toast.success(this.i18n.t('CRM.SEGMENTS.DELETED'));
    await this.router.navigate(this.listRoute());
  }

  private reject(error: unknown): TreeValidationResult {
    if (isStale(error)) {
      this.stale.set(true);
      this.failure.set(this.i18n.t('CRM.SEGMENTS.STALE'));
      return undefined;
    }
    if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') {
      const problems = crmFormProblems(this.i18n, error, this.segmentForm);
      this.serverFilterIssues.set(problems.filterIssues);
      if (problems.unmatched) {
        this.failure.set(this.i18n.t('CRM.SEGMENTS.INVALID'));
      }
      return problems.errors;
    }
    this.failure.set(failureMessage(this.i18n, error));
    this.stale.set(error instanceof ApiError && error.code === 'CONFLICT');
    return undefined;
  }
}
