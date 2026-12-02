import { Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { IconButton } from '../../shared/ui/icon-button/icon-button';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import {
  conditionCount,
  conditionOn,
  conditionPath,
  ConditionDraft,
  FilterDraft,
  FilterMode,
  GroupDraft,
  measureOf,
  measuresFor,
  operatorsOf,
} from './crm-condition-model';
import { CatalogMeasure, CrmMatch, CrmTag, RuleCatalog } from './crm-definitions.types';

/** The dictionary key of the label of a value of an enum measure. */
const ENUM_LABELS: Readonly<Record<string, string>> = {
  status: 'CRM.STATUS.',
  rfmSegment: 'CRM.SEGMENT.',
};

/**
 * Editor of the filter of a rule or of a saved segment: ONE level of groups (each with its own
 * "all"/"any" and its conditions), joined by a top "all"/"any". A condition is a measure picked
 * from the catalog of the server (a rule offers only the measures a rule may use; the ones the
 * reader may not use are not offered), a window, an operator and its value or values; a quantity
 * asks for a product and a condition on tags for a tag. The caps of the catalog (conditions and
 * groups) disable "add". Everything the user types stays in the `draft`; the page turns it into
 * the body with `filterOf` and shows the problems it finds (or the server's `422`) in `issues`,
 * by path, under the condition that has them.
 */
@Component({
  selector: 'fc-crm-condition-editor',
  imports: [Button, Checkbox, IconButton, SearchCombobox, Select, TextField, TPipe],
  templateUrl: './crm-condition-editor.html',
  styleUrl: './crm-condition-editor.css',
})
export class CrmConditionEditor {
  private readonly i18n = inject(I18nService);
  private readonly reference = inject(ReferenceApi);

  /** The filter being edited (two-way). */
  readonly draft = model.required<FilterDraft>();
  /** The catalog of the conditions. */
  readonly catalog = input.required<RuleCatalog>();
  /** Whether it is the filter of a rule or of a segment. */
  readonly mode = input.required<FilterMode>();
  /** The group of the products. */
  readonly groupId = input.required<string>();
  /** The tags a condition on tags can name. */
  readonly tags = input<readonly CrmTag[]>([]);
  /** The problems to show, by path of the filter (`groups[0].conditions[1].value`), already translated. */
  readonly issues = input<Readonly<Record<string, string>>>({});
  /** Read only. */
  readonly disabled = input(false);

  private readonly productNames = signal<Readonly<Record<string, string>>>({});

  protected readonly measures = computed(() => measuresFor(this.catalog(), this.mode()));
  protected readonly maxConditions = computed(() => this.catalog().limits['conditions']);
  protected readonly maxGroups = computed(() => this.catalog().limits['groups']);
  protected readonly canAddCondition = computed(
    () => !this.disabled() && conditionCount(this.draft()) < this.maxConditions(),
  );
  protected readonly canAddGroup = computed(
    () =>
      !this.disabled() &&
      this.draft().groups.length < this.maxGroups() &&
      conditionCount(this.draft()) < this.maxConditions(),
  );
  protected readonly matchOptions = computed<SelectOption[]>(() => [
    { value: 'all', label: this.i18n.t('CRM.RULES.MATCH.ALL') },
    { value: 'any', label: this.i18n.t('CRM.RULES.MATCH.ANY') },
  ]);
  protected readonly flagOptions = computed<SelectOption[]>(() => [
    { value: 'yes', label: this.i18n.t('COMMON.YES') },
    { value: 'no', label: this.i18n.t('COMMON.NO') },
  ]);
  protected readonly tagOptions = computed<SelectOption[]>(() =>
    this.tags().map((tag) => ({ value: tag.id, label: tag.name })),
  );
  protected readonly searchProducts = (text: string): Promise<readonly SearchOption[]> =>
    this.reference
      .lookup(this.groupId(), 'products', { q: text })
      .then((page) => page.data.map((item) => ({ value: item.id, label: item.name })));

  constructor() {
    // The names of the products a loaded rule names: asked once, never shown as raw ids.
    effect(() => {
      const known = untracked(this.productNames);
      const missing = this.draft()
        .groups.flatMap((group) => group.conditions)
        .filter((condition) => measureOf(this.catalog(), condition.measure)?.param === 'productId')
        .map((condition) => condition.param)
        .filter((id) => id !== '' && known[id] === undefined);
      if (missing.length > 0) {
        void this.resolveProducts(missing);
      }
    });
  }

  private async resolveProducts(ids: readonly string[]): Promise<void> {
    try {
      const names = await this.reference.lookupNames(this.groupId(), 'products', ids);
      this.productNames.update((known) => ({ ...known, ...names }));
    } catch {
      // The names are a convenience: the picker stays empty and the user picks the product again.
      this.productNames.update((known) => ({
        ...known,
        ...Object.fromEntries(ids.map((id) => [id, ''])),
      }));
    }
  }

  protected measure(condition: ConditionDraft): CatalogMeasure {
    return measureOf(this.catalog(), condition.measure) as CatalogMeasure;
  }

  /** The measures to offer for a condition: the usable ones, and the one it has even if the reader cannot pick it again. */
  protected measureOptions(condition: ConditionDraft): SelectOption[] {
    const options = this.measures().map((measure) => measure.id);
    const all = options.includes(condition.measure) ? options : [condition.measure, ...options];
    return all.map((id) => ({ value: id, label: this.i18n.t(`CRM.RULES.MEASURE.${id}`) }));
  }

  protected operatorOptions(condition: ConditionDraft): SelectOption[] {
    return operatorsOf(this.catalog(), this.measure(condition)).map((operator) => ({
      value: operator,
      label: this.i18n.t(`CRM.RULES.OPERATOR.${operator}`),
    }));
  }

  protected windowOptions(condition: ConditionDraft): SelectOption[] {
    return this.measure(condition)
      .windows.filter((window) => this.catalog().windows.includes(window))
      .map((window) => ({ value: window, label: this.i18n.t(`CRM.RULES.WINDOW.${window}`) }));
  }

  /** The values an enum measure takes, with their labels. */
  protected enumValues(condition: ConditionDraft): { value: string; label: string }[] {
    const prefix = ENUM_LABELS[condition.measure] ?? '';
    return (this.measure(condition).values ?? []).map((value) => ({
      value,
      label: this.i18n.t(`${prefix}${value}`),
    }));
  }

  protected productLabel(condition: ConditionDraft): string | null {
    return this.productNames()[condition.param] || null;
  }

  protected issue(group: number, condition: number, field: string): string | null {
    return this.issues()[conditionPath(group, condition, field)] ?? null;
  }

  protected groupIssue(group: number): string | null {
    return this.issues()[`groups[${String(group)}].conditions`] ?? null;
  }

  protected onTopMatch(value: string): void {
    this.draft.update((draft) => ({ ...draft, match: value as CrmMatch }));
  }

  protected onGroupMatch(group: number, value: string): void {
    this.updateGroup(group, (current) => ({ ...current, match: value as CrmMatch }));
  }

  protected onMeasure(group: number, condition: number, id: string): void {
    this.updateCondition(group, condition, () =>
      conditionOn(this.catalog(), measureOf(this.catalog(), id) as CatalogMeasure),
    );
  }

  protected patch(group: number, condition: number, change: Partial<ConditionDraft>): void {
    this.updateCondition(group, condition, (current) => ({ ...current, ...change }));
  }

  protected onProduct(group: number, condition: number, option: SearchOption | null): void {
    if (option !== null) {
      this.productNames.update((known) => ({ ...known, [option.value]: option.label }));
    }
    this.patch(group, condition, { param: option?.value ?? '' });
  }

  protected toggleValue(group: number, condition: number, value: string, on: boolean): void {
    this.updateCondition(group, condition, (current) => ({
      ...current,
      values: on
        ? [...current.values.filter((one) => one !== value), value]
        : current.values.filter((one) => one !== value),
    }));
  }

  protected addCondition(group: number): void {
    const measure = this.measures()[0];
    this.updateGroup(group, (current) => ({
      ...current,
      conditions: [...current.conditions, conditionOn(this.catalog(), measure)],
    }));
  }

  protected removeCondition(group: number, condition: number): void {
    this.draft.update((draft) => ({
      ...draft,
      groups: draft.groups
        .map((one, index) =>
          index === group
            ? { ...one, conditions: one.conditions.filter((_, at) => at !== condition) }
            : one,
        )
        .filter((one) => one.conditions.length > 0),
    }));
  }

  protected addGroup(): void {
    this.draft.update((draft) => ({
      ...draft,
      groups: [
        ...draft.groups,
        { match: 'all', conditions: [conditionOn(this.catalog(), this.measures()[0])] },
      ],
    }));
  }

  private updateGroup(group: number, change: (current: GroupDraft) => GroupDraft): void {
    this.draft.update((draft) => ({
      ...draft,
      groups: draft.groups.map((one, index) => (index === group ? change(one) : one)),
    }));
  }

  private updateCondition(
    group: number,
    condition: number,
    change: (current: ConditionDraft) => ConditionDraft,
  ): void {
    this.updateGroup(group, (current) => ({
      ...current,
      conditions: current.conditions.map((one, index) => (index === condition ? change(one) : one)),
    }));
  }
}
