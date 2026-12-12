import { computed, inject, linkedSignal, resource, Signal, WritableSignal } from '@angular/core';
import { ReferenceStore } from '../../core/reference/reference-store';
import { SessionService } from '../../core/session/session.service';
import { SelectOption } from '../../shared/ui/select/select';
import { loadAll } from '../places/lookup-loader';

/** The companies the user sees in the group, as options of a select (`companies:read` only). */
export interface CompanyChoices {
  /** The companies, by name as the list gives them. */
  readonly options: Signal<readonly SelectOption[]>;
  /** Name of a company, `null` when the user does not see it (or the list is not read yet). */
  readonly nameOf: (companyId: string | null) => string | null;
}

/**
 * Reads the companies of a group for the selects of the library (the filter, the upload, the
 * owner of an image). Nothing is read without `companies:read` or while `enabled` is false; a
 * failed read leaves the list empty, so the selects offer nothing and the page still works.
 * Call it in an injection context (a field initializer).
 *
 * @param groupId Group of the library, `undefined` while it is not known.
 * @param enabled Whether the list is needed now (a closed dialog needs none).
 */
export function createCompanyChoices(
  groupId: () => string | undefined,
  enabled: () => boolean = () => true,
): CompanyChoices {
  const store = inject(ReferenceStore);
  const session = inject(SessionService);
  const companies = resource({
    params: () => (enabled() && session.can('companies:read') ? groupId() : undefined),
    loader: ({ params }) => loadAll(store, params, 'companies'),
  });
  const options = computed<readonly SelectOption[]>(() =>
    companies.hasValue() ? companies.value().map((c) => ({ value: c.id, label: c.name })) : [],
  );
  return {
    options,
    nameOf: (companyId) => options().find((option) => option.value === companyId)?.label ?? null,
  };
}

/** The company an upload belongs to, as the dialogs that upload decide it. */
export interface UploadTarget {
  /** Companies to choose from. */
  readonly options: Signal<readonly SelectOption[]>;
  /** Whether the user must give a company (company and store administrators). */
  readonly mustChoose: Signal<boolean>;
  /** Whether the dialog asks for a company at all (the page did not fix it and there is something to choose). */
  readonly asks: Signal<boolean>;
  /** The company chosen (`''` for none: the image is shared by the whole group). */
  readonly chosen: WritableSignal<string>;
  /** Company to send with the upload, `undefined` for none. */
  readonly companyId: Signal<string | undefined>;
  /** Whether the upload can start as far as the company goes. */
  readonly ready: Signal<boolean>;
}

/**
 * The choice of the company of an upload. Company and store administrators must give one (the
 * only one they have is chosen for them); platform administrators, dealers and group
 * administrators may leave the image to the whole group. When the page already knows the company
 * (`fixed`) nothing is asked. Call it in an injection context (a field initializer).
 *
 * @param groupId Group of the library.
 * @param fixed Company the page is about, when it is one.
 * @param active Whether the choice is needed now (the dialog is open).
 */
export function createUploadTarget(
  groupId: () => string,
  fixed: () => string | undefined,
  active: () => boolean,
): UploadTarget {
  const session = inject(SessionService);
  const { options } = createCompanyChoices(groupId, () => active() && fixed() === undefined);
  const mustChoose = computed(() => {
    const role = session.me()?.role;
    return fixed() === undefined && (role === 'CA' || role === 'PA');
  });
  const chosen = linkedSignal(() => (mustChoose() && options().length === 1 ? options()[0].value : ''));
  const companyId = computed(() => fixed() ?? (chosen() === '' ? undefined : chosen()));
  return {
    options,
    mustChoose,
    asks: computed(() => fixed() === undefined && (mustChoose() || options().length > 0)),
    chosen,
    companyId,
    ready: computed(() => !mustChoose() || companyId() !== undefined),
  };
}
