import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { backend, errorBody, settle as tick } from '../../../testing/api';
import { answerGuides } from '../../../testing/stats';
import {
  CRM_AUTO_TAG,
  CRM_GROUP,
  CRM_PLACE,
  CRM_TAG,
  crmAutoTag,
  crmFilter,
  crmTag,
  crmUrl,
  openCrm,
  squash,
  crmGuide,
  guideButton,
} from '../../../testing/crm';
import { emulateNativeDialog } from '../../../testing/dialog';
import { errorOf, findControl } from '../../../testing/forms';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { Guide } from '../stats/stats-guides';
import { CrmDefinitions } from './crm-definitions';
import { CrmShell } from './crm-shell';
import { CrmTagForm } from './crm-tag-form';
import { CrmTag } from './crm-definitions.types';

const LIST = `/groups/${CRM_GROUP}/crm/tags`;
const NEW = `${LIST}/new`;
const L = {
  name: 'CRM.TAGS.FIELD.NAME',
  color: 'CRM.TAGS.FIELD.COLOR',
  description: 'CRM.TAGS.FIELD.DESCRIPTION',
  kind: 'CRM.TAGS.FIELD.KIND',
  mode: 'CRM.TAGS.FIELD.MODE',
  value: 'CRM.RULES.VALUE',
  measure: 'CRM.RULES.MEASURE_LABEL',
};
const VISITS_12 = crmFilter({ measure: 'visits', operator: 'gte', value: 12, window: '30d' });

const fail = (code: string, status: number, details?: { field: string; issue: string }[]) =>
  [errorBody(code, details), { status, statusText: 'x' }] as const;

/** Opens the form of a new tag, or of an existing one (`tag`), read with the version `etag`. */
async function open(
  options: {
    tag?: CrmTag | 'skip';
    etag?: string | null;
    id?: string;
    guides?: Guide[];
    permissions?: string[];
    tags?: CrmTag[];
  } = {},
) {
  emulateNativeDialog();
  const editing = options.tag !== undefined;
  const id = options.id ?? (editing && options.tag !== 'skip' ? options.tag!.id : CRM_TAG);
  const page = await openCrm(editing ? `${LIST}/${id}` : NEW, {
    permissions: options.permissions ?? ['crm:read', 'crm:manage'],
    definitions: { tags: options.tags ?? [] },
    guides: options.guides,
  });
  const content = () => page.root.querySelector('section.content') as HTMLElement;
  const scope = {
    get nativeElement() {
      return content();
    },
  } as unknown as ComponentFixture<unknown>;
  const view = async () => {
    await tick();
    TestBed.tick();
    page.harness.fixture.detectChanges();
    await tick();
    TestBed.tick();
    page.harness.fixture.detectChanges();
  };
  /** Answers the read of the tag the page makes when it opens. */
  const answerTag = async (
    tag: CrmTag = options.tag as CrmTag,
    etag: string | null = options.etag === undefined ? '"v1"' : options.etag,
  ) => {
    backend()
      .expectOne(crmUrl(`tags/${id}`))
      .flush({ data: tag }, etag === null ? {} : { headers: { ETag: etag } });
    await view();
  };
  if (editing && options.tag !== 'skip') {
    await answerTag();
  }
  const type = async (label: string, value: string) => {
    const control = findControl(scope, label);
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
    await view();
  };
  const submit = async () => {
    content()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => `${t.kind}: ${t.message}`);
  const formError = () => content().querySelector('fc-form-error')?.textContent?.trim() ?? null;
  const button = (text: string) =>
    [...content().querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => squash(b) === text && b.closest('dialog') === null,
    );
  const dialogButton = (text: string) =>
    [...content().querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
      (b) => squash(b) === text,
    );
  const click = async (element: HTMLElement | undefined) => {
    element!.click();
    await view();
  };
  /** Ticks the store whose name is shown in the picker. */
  const tickPlace = async (name: string) => {
    const box = [...content().querySelectorAll('fc-reference-picker label')]
      .find((l) => squash(l) === name)!
      .querySelector('input')!;
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change'));
    await view();
  };
  /** The page after a successful write: the list, whose reads are answered. */
  const settleOnList = async () => {
    for (let round = 0; round < 20 && page.router.url.endsWith('/new'); round++) {
      await view();
    }
    await view();
    await page.flushDefinitions();
    await view();
  };
  return {
    ...page,
    content,
    scope,
    view,
    answerTag,
    type,
    submit,
    toasts,
    formError,
    button,
    dialogButton,
    click,
    tickPlace,
    settleOnList,
    error: (label: string) => errorOf(scope, label),
    control: (label: string) => findControl(scope, label),
    title: () => content().querySelector('h2')?.textContent?.trim(),
  };
}

afterEach(() => {
  answerGuides();
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('CrmTagForm: a new tag', () => {
  it('starts as a manual blue tag with a sample chip, no rule and no delete', async () => {
    const { content, control, title, button, router } = await open();
    expect(title()).toBe('CRM.TAGS.NEW');
    expect((control(L.name) as HTMLInputElement).value).toBe('');
    expect((control(L.color) as HTMLSelectElement).value).toBe('blue');
    expect((control(L.kind) as HTMLSelectElement).value).toBe('manual');
    expect((control(L.kind) as HTMLSelectElement).disabled).toBe(false);
    const chip = content().querySelector('fc-crm-tag-chip')!;
    expect(chip.getAttribute('data-color')).toBe('blue');
    expect(squash(chip)).toBe('CRM.TAGS.FIELD.SAMPLE');
    expect(content().querySelector('fc-crm-condition-editor')).toBeNull();
    expect(content().querySelector('.preview')).toBeNull();
    expect(button('CRM.TAGS.DELETE.ACTION')).toBeUndefined();
    expect(button('CRM.TAGS.CREATE')).toBeDefined();
    expect(content().querySelector('.head a')!.getAttribute('href')).toBe(LIST);
    expect(router.url).toBe(NEW);
  });

  it('shows the problem of a field when the user leaves it', async () => {
    const { control, error, view, type } = await open();
    control(L.name).dispatchEvent(new Event('blur'));
    await view();
    expect(error(L.name)).toBe('FORM.ISSUE.REQUIRED');
    await type(L.description, 'y'.repeat(201));
    control(L.description).dispatchEvent(new Event('blur'));
    await view();
    expect(error(L.description)).toBe('FORM.ISSUE.MAX_LENGTH');
  });

  it('asks for the name and checks the lengths before sending', async () => {
    const { submit, error, type, view, content } = await open();
    await submit();
    expect(error(L.name)).toBe('FORM.ISSUE.REQUIRED');
    await type(L.name, 'x'.repeat(41));
    await type(L.description, 'y'.repeat(201));
    await submit();
    expect(error(L.name)).toBe('FORM.ISSUE.MAX_LENGTH');
    expect(error(L.description)).toBe('FORM.ISSUE.MAX_LENGTH');
    await type(L.name, 'x'.repeat(40));
    await type(L.description, 'y'.repeat(200));
    expect(error(L.name)).toBe('');
    expect(error(L.description)).toBe('');
    await view();
    expect(content().querySelector('fc-crm-tag-chip')!.textContent).toContain('x'.repeat(40));
  });

  it('creates a manual tag with an Idempotency-Key, says so and goes back to the list', async () => {
    const { type, submit, toasts, router, settleOnList, content } = await open();
    await type(L.name, ' Amico ');
    await type(L.color, 'pink');
    await type(L.description, ' Un amico ');
    expect(content().querySelector('fc-crm-tag-chip')!.getAttribute('data-color')).toBe('pink');
    await submit();
    const sent = backend().expectOne(crmUrl('tags'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.request.body).toEqual({
      name: 'Amico',
      color: 'pink',
      description: 'Un amico',
      kind: 'manual',
    });
    sent.flush(
      { data: crmTag() },
      { status: 201, statusText: 'Created', headers: { ETag: '"v1"' } },
    );
    await settleOnList();
    expect(toasts()).toEqual(['success: CRM.TAGS.CREATED']);
    expect(router.url).toBe(LIST);
  });

  it('omits an empty description', async () => {
    const { type, submit, settleOnList } = await open();
    await type(L.name, 'Amico');
    await submit();
    const sent = backend().expectOne(crmUrl('tags'));
    expect(sent.request.body).toEqual({ name: 'Amico', color: 'blue', kind: 'manual' });
    sent.flush({ data: crmTag() }, { status: 201, statusText: 'Created' });
    await settleOnList();
  });

  it('creates an automatic tag with its mode, stores and conditions', async () => {
    const { type, submit, tickPlace, content, router, settleOnList, control } = await open();
    await type(L.name, 'Abituale');
    await type(L.kind, 'automatic');
    expect((control(L.mode) as HTMLSelectElement).value).toBe('dynamic');
    expect(content().textContent).toContain('CRM.TAGS.DEFINITION.dynamic');
    await type(L.mode, 'earned');
    expect(content().textContent).toContain('CRM.TAGS.DEFINITION.earned');
    expect(content().textContent).toContain('CRM.TAGS.PLACES_ALL');
    await tickPlace('Bar Roma');
    expect(content().textContent).toContain('Bar Roma');
    await type(L.value, '12');
    await submit();
    const sent = backend().expectOne(crmUrl('tags'));
    expect(sent.request.body).toEqual({
      name: 'Abituale',
      color: 'blue',
      kind: 'automatic',
      rule: { mode: 'earned', placeIds: [CRM_PLACE], filter: VISITS_12 },
    });
    sent.flush({ data: crmAutoTag() }, { status: 201, statusText: 'Created' });
    await settleOnList();
    expect(router.url).toBe(LIST);
  });

  it('shows the conditions that are wrong, without asking the server, and says so in the form', async () => {
    const { type, submit, content, error, formError } = await open();
    await type(L.name, 'Abituale');
    await type(L.kind, 'automatic');
    expect(error(L.value)).toBe('');
    await submit();
    expect(error(L.value)).toBe('FORM.ISSUE.REQUIRED');
    expect(formError()).toBe('CRM.TAGS.CONDITIONS_INVALID');
    expect(content().querySelector('fc-form-error + button')).toBeNull();
    await type(L.value, '12');
    expect(error(L.value)).toBe('');
  });

  it('reuses the key when the same request is retried and takes a new one when it changes', async () => {
    const { type, submit, formError, view } = await open();
    await type(L.name, 'Amico');
    await submit();
    const first = backend().expectOne(crmUrl('tags'));
    const key = first.request.headers.get('Idempotency-Key');
    first.flush(...fail('INTERNAL_ERROR', 500));
    await view();
    expect(formError()).toBe('ERRORS.API.INTERNAL_ERROR');
    await submit();
    const retry = backend().expectOne(crmUrl('tags'));
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush(...fail('INTERNAL_ERROR', 500));
    await view();
    await type(L.name, 'Amico 2');
    await submit();
    const changed = backend().expectOne(crmUrl('tags'));
    expect(changed.request.headers.get('Idempotency-Key')).not.toBe(key);
    changed.flush(...fail('INTERNAL_ERROR', 500));
    await view();
  });

  it('puts the 422 on the field, the places and the condition that have the problem', async () => {
    const { type, submit, view, error, formError, content } = await open();
    await type(L.name, 'Abituale');
    await type(L.kind, 'automatic');
    await type(L.value, '12');
    await submit();
    backend()
      .expectOne(crmUrl('tags'))
      .flush(
        ...fail('VALIDATION_ERROR', 422, [
          { field: 'name', issue: 'maximum' },
          { field: 'name', issue: 'required' },
          { field: 'rule.placeIds.0', issue: 'invalid' },
          { field: 'rule.filter.groups[0].conditions[0].value', issue: 'maximum' },
          { field: 'rule.filter.groups[0].conditions[0].value', issue: 'required' },
        ]),
      );
    await view();
    expect(error(L.name)).toBe('FORM.ISSUE.MAXIMUM');
    expect(error(L.value)).toBe('FORM.ISSUE.MAXIMUM');
    expect(content().querySelector('fc-reference-picker')!.textContent).toContain(
      'FORM.ISSUE.INVALID',
    );
    expect(formError()).toBeNull();
  });

  it('says it in the form when a problem belongs to no field, and without details', async () => {
    const { type, submit, view, formError } = await open();
    await type(L.name, 'Abituale');
    await type(L.kind, 'automatic');
    await type(L.value, '12');
    await submit();
    backend()
      .expectOne(crmUrl('tags'))
      .flush(
        ...fail('VALIDATION_ERROR', 422, [
          { field: 'rule.filter.groups', issue: 'maximum' },
          { field: 'bogus', issue: 'invalid' },
        ]),
      );
    await view();
    expect(formError()).toBe('CRM.TAGS.INVALID');
    await type(L.value, '13');
    await submit();
    backend()
      .expectOne(crmUrl('tags'))
      .flush(...fail('VALIDATION_ERROR', 422));
    await view();
    expect(formError()).toBe('CRM.TAGS.INVALID');
  });

  it('shows the other failures, and a 409 offers to read again', async () => {
    const { type, submit, view, formError, button, content } = await open();
    await type(L.name, 'Amico');
    await submit();
    backend()
      .expectOne(crmUrl('tags'))
      .flush(...fail('CONFLICT', 409));
    await view();
    expect(formError()).toBe('ERRORS.API.CONFLICT');
    expect(button('CRM.TAGS.RELOAD')).toBeDefined();
    await submit();
    backend()
      .expectOne(crmUrl('tags'))
      .flush(...fail('FORBIDDEN', 403));
    await view();
    expect(formError()).toBe('ERRORS.API.FORBIDDEN');
    expect(button('CRM.TAGS.RELOAD')).toBeUndefined();
    expect(content().querySelector('form')).not.toBeNull();
  });

  it('keeps the submit button waiting while the request is open', async () => {
    const { type, submit, content } = await open();
    await type(L.name, 'Amico');
    await submit();
    const sent = backend().expectOne(crmUrl('tags'));
    expect(content().querySelector('button[type=submit]')!.getAttribute('aria-busy')).not.toBe(
      null,
    );
    expect(content().querySelector('fc-action-bar button[type=submit]')).not.toBeNull();
    sent.flush(...fail('INTERNAL_ERROR', 500));
    await tick();
  });
});

describe('CrmTagForm: before the catalog is read', () => {
  it('has no conditions yet, then starts with one when the catalog arrives', async () => {
    const open$ = signal(false);
    TestBed.overrideComponent(CrmShell, {
      remove: { providers: [CrmDefinitions] },
      add: {
        providers: [
          {
            provide: CrmDefinitions,
            useFactory: () => {
              const definitions = new CrmDefinitions();
              const real = definitions.catalog;
              (definitions as unknown as { catalog: unknown }).catalog = computed(() =>
                open$() ? real() : null,
              );
              return definitions;
            },
          },
        ],
      },
    });
    const { content, view, harness } = await open();
    expect(content().querySelector('p[role=status]')!.textContent).toContain('COMMON.LOADING');
    const form = harness.routeDebugElement!.query(By.directive(CrmTagForm)).componentInstance as {
      filterDraft(): unknown;
    };
    expect(form.filterDraft()).toBeNull();
    open$.set(true);
    await view();
    expect(content().querySelector('form')).not.toBeNull();
    expect(form.filterDraft()).not.toBeNull();
  });

  it('draws no editor while the conditions are gone', async () => {
    const { content, view, harness, type } = await open();
    await type(L.kind, 'automatic');
    expect(content().querySelector('fc-crm-condition-editor')).not.toBeNull();
    const form = harness.routeDebugElement!.query(By.directive(CrmTagForm)).componentInstance as {
      filterDraft: { set(value: null): void };
    };
    form.filterDraft.set(null);
    await view();
    expect(content().querySelector('fc-crm-condition-editor')).toBeNull();
  });
});

describe('CrmTagForm: preview of a rule', () => {
  async function automatic() {
    const page = await open();
    await page.type(L.name, 'Abituale');
    await page.type(L.kind, 'automatic');
    await page.type(L.value, '12');
    return page;
  }

  it('puts the info buttons of the guides next to the titles of the conditions and of the preview', async () => {
    const guides = [crmGuide('crm.conditions'), crmGuide('crm.preview')];
    const { content, type, view } = await open({ guides });
    await type(L.kind, 'automatic');
    answerGuides(guides);
    await view();
    const heading = (id: string) =>
      content().querySelector(`section[aria-labelledby="${id}"] .heading`)!;
    expect(guideButton(heading('crm-tag-conditions'))).toBe(
      'STATS.GUIDE.READ {"title":"crm.conditions"}',
    );
    expect(guideButton(heading('crm-tag-preview'))).toBe(
      'STATS.GUIDE.READ {"title":"crm.preview"}',
    );
  });

  it('says how many customers the rule finds today, with a sample, and writes nothing', async () => {
    const { button, click, content, view, tickPlace } = await automatic();
    await tickPlace('Bar Roma');
    await click(button('CRM.TAGS.PREVIEW.RUN'));
    const sent = backend().expectOne(crmUrl('tags/preview'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual({
      rule: { mode: 'dynamic', placeIds: [CRM_PLACE], filter: VISITS_12 },
    });
    sent.flush({
      data: {
        count: 42,
        sample: [
          { id: 'a', name: 'Mario Rossi' },
          { id: 'b', name: null },
        ],
      },
    });
    await view();
    expect(content().querySelector('.preview [role=status]')!.textContent).toContain(
      'CRM.TAGS.PREVIEW.COUNT {"count":42}',
    );
    expect([...content().querySelectorAll('.preview li')].map((li) => squash(li))).toEqual([
      'Mario Rossi',
      'CRM.CUSTOMERS.UNNAMED',
    ]);
  });

  it('drops the preview when the rule changes, so it never describes another rule', async () => {
    const { button, click, content, view, type } = await automatic();
    await click(button('CRM.TAGS.PREVIEW.RUN'));
    backend()
      .expectOne(crmUrl('tags/preview'))
      .flush({ data: { count: 0, sample: [] } });
    await view();
    expect(content().querySelector('.preview [role=status]')).not.toBeNull();
    expect(content().querySelector('.preview li')).toBeNull();
    await type(L.value, '13');
    expect(content().querySelector('.preview [role=status]')).toBeNull();
  });

  it('shows the failure of a preview and clears it on the next', async () => {
    const { button, click, content, view } = await automatic();
    await click(button('CRM.TAGS.PREVIEW.RUN'));
    backend()
      .expectOne(crmUrl('tags/preview'))
      .flush(...fail('INTERNAL_ERROR', 500));
    await view();
    expect(content().querySelector('.preview fc-form-error')!.textContent).toContain(
      'ERRORS.API.INTERNAL_ERROR',
    );
    await click(button('CRM.TAGS.PREVIEW.RUN'));
    expect(content().querySelector('.preview fc-form-error')).toBeNull();
    backend()
      .expectOne(crmUrl('tags/preview'))
      .flush({ data: { count: 1, sample: [] } });
    await view();
  });

  it('does not ask the server while the conditions have problems', async () => {
    const { button, click, error, type } = await automatic();
    await type(L.value, '');
    await click(button('CRM.TAGS.PREVIEW.RUN'));
    expect(error(L.value)).toBe('FORM.ISSUE.REQUIRED');
    backend().expectNone(crmUrl('tags/preview'));
  });
});

describe('CrmTagForm: an existing tag', () => {
  it('shows the loading state until the tag is read', async () => {
    const { content, answerTag } = await open({ tag: 'skip', id: CRM_TAG });
    expect(content().querySelector('p[role=status]')!.textContent).toContain('COMMON.LOADING');
    await answerTag(crmTag());
    expect(content().querySelector('p[role=status]')).toBeNull();
  });

  it('shows the tag, with the kind and the mode that cannot be changed', async () => {
    const { control, title, button, content } = await open({
      tag: crmAutoTag({ description: 'Chi viene spesso' }),
    });
    expect(title()).toBe('CRM.TAGS.EDIT');
    expect((control(L.name) as HTMLInputElement).value).toBe('Abituale');
    expect((control(L.color) as HTMLSelectElement).value).toBe('blue');
    expect((control(L.description) as unknown as HTMLTextAreaElement).value).toBe(
      'Chi viene spesso',
    );
    expect((control(L.kind) as HTMLSelectElement).value).toBe('automatic');
    expect((control(L.kind) as HTMLSelectElement).disabled).toBe(true);
    expect((control(L.mode) as HTMLSelectElement).disabled).toBe(true);
    expect((control(L.value) as HTMLInputElement).value).toBe('12');
    expect(content().textContent).toContain('CRM.TAGS.FIELD.FIXED_HINT');
    expect(button('COMMON.SAVE')).toBeDefined();
    expect(button('CRM.TAGS.DELETE.ACTION')).toBeDefined();
  });

  it('sends only what changed, with the version read in If-Match', async () => {
    const { type, submit, toasts, router, settleOnList } = await open({
      tag: crmTag({ description: 'Vecchia' }),
      etag: '"v7"',
    });
    await type(L.name, 'Amica');
    await type(L.color, 'teal');
    await type(L.description, '');
    await submit();
    const sent = backend().expectOne(crmUrl(`tags/${CRM_TAG}`));
    expect(sent.request.method).toBe('PATCH');
    expect(sent.request.headers.get('If-Match')).toBe('"v7"');
    expect(sent.request.body).toEqual({ name: 'Amica', color: 'teal', description: null });
    sent.flush({ data: crmTag({ name: 'Amica' }) }, { headers: { ETag: '"v8"' } });
    await settleOnList();
    expect(toasts()).toEqual(['success: CRM.TAGS.SAVED']);
    expect(router.url).toBe(LIST);
  });

  it('sends a description that was added, and no If-Match when the server gave no version', async () => {
    const { type, submit, settleOnList } = await open({ tag: crmTag(), etag: null });
    await type(L.description, 'Nuova');
    await submit();
    const sent = backend().expectOne(crmUrl(`tags/${CRM_TAG}`));
    expect(sent.request.headers.has('If-Match')).toBe(false);
    expect(sent.request.body).toEqual({ description: 'Nuova' });
    sent.flush({ data: crmTag({ description: 'Nuova' }) });
    await settleOnList();
  });

  it('sends the rule (stores and filter) when it changed, never the mode', async () => {
    const { type, submit, tickPlace, settleOnList } = await open({ tag: crmAutoTag() });
    await tickPlace('Bar Roma');
    await type(L.value, '15');
    await submit();
    const sent = backend().expectOne(crmUrl(`tags/${CRM_AUTO_TAG}`));
    expect(sent.request.body).toEqual({
      rule: {
        placeIds: [CRM_PLACE],
        filter: crmFilter({ measure: 'visits', operator: 'gte', value: 15, window: 'window' }),
      },
    });
    sent.flush({ data: crmAutoTag() });
    await settleOnList();
  });

  it('sends nothing, and stays, when nothing changed', async () => {
    const { submit, router, toasts } = await open({ tag: crmAutoTag() });
    await submit();
    backend().expectNone(crmUrl(`tags/${CRM_AUTO_TAG}`));
    expect(router.url).toBe(`${LIST}/${CRM_AUTO_TAG}`);
    expect(toasts()).toEqual([]);
  });

  it('asks to read again after a 412, and reads the tag and the definitions again', async () => {
    const { type, submit, view, formError, button, click, answerTag, flushDefinitions, control } =
      await open({ tag: crmTag(), etag: '"v1"' });
    await type(L.name, 'Amica');
    await submit();
    backend()
      .expectOne(crmUrl(`tags/${CRM_TAG}`))
      .flush(...fail('PRECONDITION_FAILED', 412));
    await view();
    expect(formError()).toBe('CRM.TAGS.STALE');
    await click(button('CRM.TAGS.RELOAD'));
    expect(formError()).toBeNull();
    await answerTag(crmTag({ name: 'Da altri', revision: 2 }), '"v2"');
    await flushDefinitions();
    expect((control(L.name) as HTMLInputElement).value).toBe('Da altri');
    await type(L.name, 'Mia');
    await submit();
    const retry = backend().expectOne(crmUrl(`tags/${CRM_TAG}`));
    expect(retry.request.headers.get('If-Match')).toBe('"v2"');
    retry.flush(...fail('INTERNAL_ERROR', 500));
    await view();
  });

  it('shows a 422 of a change on its field', async () => {
    const { type, submit, view, error } = await open({ tag: crmTag() });
    await type(L.name, 'Amica');
    await submit();
    backend()
      .expectOne(crmUrl(`tags/${CRM_TAG}`))
      .flush(...fail('VALIDATION_ERROR', 422, [{ field: 'name', issue: 'duplicate' }]));
    await view();
    expect(error(L.name)).not.toBe('');
  });

  describe('delete', () => {
    it('asks first, then deletes with the version, says so and goes back to the list', async () => {
      const { button, click, dialogButton, toasts, router, content, settleOnList } = await open({
        tag: crmTag(),
        etag: '"v4"',
      });
      await click(button('CRM.TAGS.DELETE.ACTION'));
      expect(content().querySelector('dialog[open]')!.textContent).toContain(
        'CRM.TAGS.DELETE.CONFIRM {"name":"Amico"}',
      );
      await click(dialogButton('CRM.TAGS.DELETE.ACTION'));
      const sent = backend().expectOne(crmUrl(`tags/${CRM_TAG}`));
      expect(sent.request.method).toBe('DELETE');
      expect(sent.request.headers.get('If-Match')).toBe('"v4"');
      sent.flush(null, { status: 204, statusText: 'No Content' });
      await settleOnList();
      expect(toasts()).toEqual(['success: CRM.TAGS.DELETED']);
      expect(router.url).toBe(LIST);
    });

    it('deletes without If-Match when the server gave no version', async () => {
      const { button, click, dialogButton, settleOnList } = await open({
        tag: crmTag(),
        etag: null,
      });
      await click(button('CRM.TAGS.DELETE.ACTION'));
      await click(dialogButton('CRM.TAGS.DELETE.ACTION'));
      const sent = backend().expectOne(crmUrl(`tags/${CRM_TAG}`));
      expect(sent.request.headers.has('If-Match')).toBe(false);
      sent.flush(null, { status: 204, statusText: 'No Content' });
      await settleOnList();
    });

    it('does nothing when the user cancels', async () => {
      const { button, click, dialogButton, content } = await open({ tag: crmTag() });
      await click(button('CRM.TAGS.DELETE.ACTION'));
      await click(dialogButton('COMMON.CANCEL'));
      expect(content().querySelector('dialog[open]')).toBeNull();
    });

    it('says the tag was changed after it was read on a 412', async () => {
      const { button, click, dialogButton, view, formError, content } = await open({
        tag: crmTag(),
      });
      await click(button('CRM.TAGS.DELETE.ACTION'));
      await click(dialogButton('CRM.TAGS.DELETE.ACTION'));
      backend()
        .expectOne(crmUrl(`tags/${CRM_TAG}`))
        .flush(...fail('PRECONDITION_FAILED', 412));
      await view();
      expect(formError()).toBe('CRM.TAGS.STALE');
      expect(button('CRM.TAGS.RELOAD')).toBeDefined();
      expect(content().querySelector('dialog[open]')).toBeNull();
    });

    it('shows any other failure and lets the user try again', async () => {
      const { button, click, dialogButton, view, formError } = await open({ tag: crmTag() });
      await click(button('CRM.TAGS.DELETE.ACTION'));
      await click(dialogButton('CRM.TAGS.DELETE.ACTION'));
      backend()
        .expectOne(crmUrl(`tags/${CRM_TAG}`))
        .flush(...fail('INTERNAL_ERROR', 500));
      await view();
      expect(formError()).toBe('ERRORS.API.INTERNAL_ERROR');
      expect(button('CRM.TAGS.RELOAD')).toBeUndefined();
      expect(button('CRM.TAGS.DELETE.ACTION')!.disabled).toBe(false);
    });
  });
});

describe('CrmTagForm: when the tag cannot be read', () => {
  it('shows the failure with its request id and reads again on retry', async () => {
    const { content, view, click, button, answerTag, flushDefinitions } = await open({
      tag: 'skip',
      id: CRM_TAG,
    });
    backend()
      .expectOne(crmUrl(`tags/${CRM_TAG}`))
      .flush(errorBody('NOT_FOUND'), {
        status: 404,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-9' },
      });
    await view();
    const state = content().querySelector('fc-error-state')!;
    expect(state.textContent).toContain('CRM.TAGS.LOAD_ERROR');
    expect(state.textContent).toContain('ERRORS.API.NOT_FOUND');
    expect(state.textContent).toContain('req-9');
    expect(content().querySelector('a[href$="/crm/tags"]')).not.toBeNull();
    await click(button('COMMON.RETRY'));
    await answerTag(crmTag());
    await flushDefinitions();
    expect(content().querySelector('fc-error-state')).toBeNull();
    expect(content().querySelector('form')).not.toBeNull();
  });

  it('shows the generic message for a failure that is not an API error, without a request id', async () => {
    const { content, view } = await open({ tag: 'skip', id: CRM_TAG });
    backend()
      .expectOne(crmUrl(`tags/${CRM_TAG}`))
      .flush(null);
    await view();
    const state = content().querySelector('fc-error-state')!;
    expect(state.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    expect(state.querySelector('.request-id')).toBeNull();
  });

  it('shows the failure of the definitions (the catalog) too, and reads them again on retry', async () => {
    const { content, view, click, button, harness, flushDefinitions } = await open();
    harness.routeDebugElement!.injector.get(CrmDefinitions).reload();
    await view();
    backend()
      .expectOne(crmUrl('rule-catalog'))
      .flush(...fail('INTERNAL_ERROR', 500));
    backend().expectOne(crmUrl('tags')).flush({ data: [] });
    backend().expectOne(crmUrl('segments')).flush({ data: [] });
    await view();
    expect(content().querySelector('fc-error-state')!.textContent).toContain(
      'ERRORS.API.INTERNAL_ERROR',
    );
    await click(button('COMMON.RETRY'));
    await flushDefinitions();
    expect(content().querySelector('form')).not.toBeNull();
  });
});
