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
  disabled,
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
import { ReferenceApi } from '../../core/reference/reference-api';
import { fieldErrorMessage, failureMessage, focusFirstError } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { TextField } from '../../shared/ui/text-field/text-field';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { isStale } from '../companies/company-errors';
import { apiErrorOf } from '../profile/sessions';
import { ReferenceLoader, ReferencePicker } from '../users/reference-picker';
import { StatsFilters } from '../stats/stats-filters';
import { CrmConditionEditor } from './crm-condition-editor';
import { draftIssues, draftOf, emptyFilter, filterOf, FilterDraft } from './crm-condition-model';
import { CrmDefinitions } from './crm-definitions';
import {
  CRM_LIMITS,
  CrmPreview,
  CrmTag,
  TAG_COLORS,
  TagKind,
  TagMode,
  Versioned,
} from './crm-definitions.types';
import { crmFormProblems } from './crm-form-errors';
import { placesText } from './crm-places-text';
import { CrmTagChip } from './crm-tag-chip';
import { LinkButton } from '../../shared/ui/button/link-button';
import { StatsGuide } from '../stats/stats-guide';

/** The form of a tag as the user fills it. */
interface TagModel {
  name: string;
  description: string;
  color: string;
  kind: TagKind;
  mode: TagMode;
  placeIds: string[];
}

const EMPTY: TagModel = {
  name: '',
  description: '',
  color: 'blue',
  kind: 'manual',
  mode: 'dynamic',
  placeIds: [],
};

function toModel(tag: CrmTag | null): TagModel {
  return tag === null
    ? { ...EMPTY, placeIds: [] }
    : {
        name: tag.name,
        description: tag.description ?? '',
        color: tag.color,
        kind: tag.kind,
        mode: tag.rule?.mode ?? 'dynamic',
        placeIds: [...(tag.rule?.placeIds ?? [])],
      };
}

/**
 * The form of a tag (`groups/:groupId/crm/tags/new` and `…/tags/:tagId`), for the group
 * administrator (`crm:manage`): name, color (a palette key), description and the kind, which is
 * fixed at creation. An automatic tag has a mode (computed at every read, or earned for good,
 * also fixed), the stores its rule looks at (none: every store) and its conditions, written in
 * the shared condition editor. "Anteprima" says how many customers the rule would tag today,
 * with a sample of 20, and writes nothing. A save sends what changed with the version read in
 * `If-Match` (a stale one asks to read again); a creation has an `Idempotency-Key`. Server
 * `422`s land on their field or under the condition that has them. Deleting asks to confirm and
 * removes the tag from every customer.
 */
@Component({
  selector: 'fc-crm-tag-form',
  imports: [
    ActionBar,
    LinkButton,
    Button,
    ConfirmDialog,
    CrmConditionEditor,
    CrmTagChip,
    ErrorState,
    FormError,
    FormField,
    ReferencePicker,
    RouterLink,
    Select,
    StatsGuide,
    Textarea,
    TextField,
    TPipe,
  ],
  templateUrl: './crm-tag-form.html',
  styleUrl: './crm-tag-form.css',
})
export class CrmTagForm {
  protected readonly definitions = inject(CrmDefinitions);
  protected readonly filters = inject(StatsFilters);
  protected readonly i18n = inject(I18nService);
  private readonly reference = inject(ReferenceApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly key = new IdempotencyKey();

  /** The tag of the route; none on the page of a new tag. */
  readonly tagId = input<string>();

  protected readonly limits = CRM_LIMITS;
  protected readonly isNew = computed(() => this.tagId() === undefined);
  protected readonly groupId = computed(() => this.filters.groupId() as string);
  protected readonly listRoute = computed(() => ['/groups', this.groupId(), 'crm', 'tags']);

  private readonly loaded = resource({
    params: () => {
      const id = this.tagId();
      return id === undefined ? undefined : { groupId: this.filters.groupId(), id };
    },
    loader: ({ params }) => this.definitions.readTag(params.id),
  });
  /** The tag as the server has it, with its version; replaced by every save. */
  private readonly saved = linkedSignal<Versioned<CrmTag> | undefined, Versioned<CrmTag> | null>({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (value) => value ?? null,
  });
  protected readonly tag = computed(() => this.saved()?.item ?? null);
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

  protected readonly model = linkedSignal<TagModel>(() => toModel(this.tag()));
  protected readonly filterDraft = linkedSignal<FilterDraft | null>(() => {
    const catalog = this.definitions.catalog();
    const rule = this.tag()?.rule;
    if (rule !== null && rule !== undefined) {
      return draftOf(rule.filter);
    }
    return catalog === null ? null : emptyFilter(catalog, 'rule');
  });
  protected readonly tagForm = form(this.model, (path) => {
    validate(path.name, ({ value }) => {
      const text = value().trim();
      if (text === '') {
        return { kind: 'required' };
      }
      return text.length > CRM_LIMITS.tagName ? { kind: 'maxLength' } : undefined;
    });
    validate(path.description, ({ value }) =>
      value().trim().length > CRM_LIMITS.description ? { kind: 'maxLength' } : undefined,
    );
    disabled(path.kind, () => !this.isNew());
    disabled(path.mode, () => !this.isNew());
  });

  protected readonly automatic = computed(() => this.model().kind === 'automatic');
  protected readonly colorOptions = computed<SelectOption[]>(() =>
    TAG_COLORS.map((color) => ({ value: color, label: this.i18n.t(`CRM.TAGS.COLOR.${color}`) })),
  );
  protected readonly kindOptions = computed<SelectOption[]>(() => [
    { value: 'manual', label: this.i18n.t('CRM.TAGS.KIND.manual') },
    { value: 'automatic', label: this.i18n.t('CRM.TAGS.KIND.automatic') },
  ]);
  protected readonly modeOptions = computed<SelectOption[]>(() => [
    { value: 'dynamic', label: this.i18n.t('CRM.TAGS.MODE.dynamic') },
    { value: 'earned', label: this.i18n.t('CRM.TAGS.MODE.earned') },
  ]);
  protected readonly placeLoader = computed<ReferenceLoader>(
    () => (query) => this.reference.places(this.groupId(), query),
  );
  protected readonly placesSummary = computed(() =>
    placesText(this.i18n, this.model().placeIds, this.definitions.placesOf(this.model().placeIds)),
  );
  protected readonly modeHint = computed(() =>
    this.i18n.t(`CRM.TAGS.DEFINITION.${this.model().mode}`),
  );

  /** The problems of the filter by path, found before sending (never before the first send) and by the server. */
  private readonly attempted = signal(false);
  private readonly serverFilterIssues = signal<Readonly<Record<string, string>>>({});
  protected readonly conditionIssues = computed<Readonly<Record<string, string>>>(() => {
    const catalog = this.definitions.catalog();
    const draft = this.filterDraft();
    const local =
      this.attempted() && catalog !== null && draft !== null
        ? Object.fromEntries(
            Object.entries(draftIssues(draft, catalog, 'rule')).map(([path, issue]) => [
              path,
              this.i18n.t(issueMessageKey(issue)),
            ]),
          )
        : {};
    return { ...local, ...this.serverFilterIssues() };
  });

  protected readonly failure = signal<string | null>(null);
  protected readonly stale = signal(false);
  protected readonly submitting = computed(() => this.tagForm().submitting());

  protected readonly previewing = signal(false);
  /** The last preview; dropped when the rule changes, so it never describes another rule. */
  protected readonly preview = linkedSignal<unknown, CrmPreview | null>({
    source: () => JSON.stringify([this.filterDraft(), this.model().placeIds, this.model().mode]),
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

  /** The body of a creation, or of a modification (what changed), for a valid form. */
  private body(): Record<string, unknown> {
    const model = this.model();
    const catalog = this.definitions.catalog()!;
    const description = model.description.trim();
    const rule =
      model.kind === 'automatic'
        ? {
            mode: model.mode,
            placeIds: [...model.placeIds].sort(),
            filter: filterOf(this.filterDraft()!, catalog),
          }
        : undefined;
    const current = this.tag();
    if (current === null) {
      return {
        name: model.name.trim(),
        color: model.color,
        ...(description === '' ? {} : { description }),
        kind: model.kind,
        ...(rule === undefined ? {} : { rule }),
      };
    }
    const changes: Record<string, unknown> = {};
    if (model.name.trim() !== current.name) {
      changes['name'] = model.name.trim();
    }
    if (model.color !== current.color) {
      changes['color'] = model.color;
    }
    if (description !== (current.description ?? '')) {
      changes['description'] = description === '' ? null : description;
    }
    if (rule !== undefined && JSON.stringify(rule) !== JSON.stringify(current.rule)) {
      changes['rule'] = { placeIds: rule.placeIds, filter: rule.filter };
    }
    return changes;
  }

  /** The rule as it stands, `null` while its conditions have problems. */
  private rule() {
    const catalog = this.definitions.catalog();
    const draft = this.filterDraft();
    if (
      catalog === null ||
      draft === null ||
      Object.keys(draftIssues(draft, catalog, 'rule')).length > 0
    ) {
      return null;
    }
    return {
      mode: this.model().mode,
      placeIds: [...this.model().placeIds].sort(),
      filter: filterOf(draft, catalog),
    };
  }

  protected async onPreview(): Promise<void> {
    const rule = this.rule();
    if (rule === null) {
      this.attempted.set(true);
      return;
    }
    this.previewing.set(true);
    this.previewFailure.set(null);
    try {
      this.preview.set(await this.definitions.previewTag(rule));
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
    const localIssues = this.automatic() && this.rule() === null;
    await submit(this.tagForm, {
      action: async () => {
        if (localIssues) {
          this.failure.set(this.i18n.t('CRM.TAGS.CONDITIONS_INVALID'));
          return undefined;
        }
        this.failure.set(null);
        this.stale.set(false);
        const wasNew = this.isNew();
        const body = this.body();
        if (!wasNew && Object.keys(body).length === 0) {
          return undefined;
        }
        let result: Versioned<CrmTag>;
        try {
          result = wasNew
            ? await this.definitions.createTag(body, this.key.forBody(body))
            : await this.definitions.updateTag(this.tagId() as string, body, this.saved()!.etag);
        } catch (error) {
          return this.reject(error);
        }
        this.key.reset();
        this.saved.set(result);
        this.definitions.reloadTags();
        this.toast.success(this.i18n.t(wasNew ? 'CRM.TAGS.CREATED' : 'CRM.TAGS.SAVED'));
        await this.router.navigate(this.listRoute());
        return undefined;
      },
      onInvalid: () =>
        afterNextRender(() => focusFirstError(this.tagForm), { injector: this.injector }),
    });
  }

  protected async remove(): Promise<void> {
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.definitions.deleteTag(this.tagId() as string, this.saved()!.etag);
    } catch (error) {
      this.failure.set(
        isStale(error) ? this.i18n.t('CRM.TAGS.STALE') : failureMessage(this.i18n, error),
      );
      this.stale.set(isStale(error));
      this.busy.set(false);
      this.deleteOpen.set(false);
      return;
    }
    this.busy.set(false);
    this.deleteOpen.set(false);
    this.definitions.reloadTags();
    this.toast.success(this.i18n.t('CRM.TAGS.DELETED'));
    await this.router.navigate(this.listRoute());
  }

  private reject(error: unknown): TreeValidationResult {
    if (isStale(error)) {
      this.stale.set(true);
      this.failure.set(this.i18n.t('CRM.TAGS.STALE'));
      return undefined;
    }
    if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') {
      const problems = crmFormProblems(this.i18n, error, this.tagForm);
      this.serverFilterIssues.set(problems.filterIssues);
      if (problems.unmatched) {
        this.failure.set(this.i18n.t('CRM.TAGS.INVALID'));
      }
      return problems.errors;
    }
    this.failure.set(failureMessage(this.i18n, error));
    this.stale.set(error instanceof ApiError && error.code === 'CONFLICT');
    return undefined;
  }
}
