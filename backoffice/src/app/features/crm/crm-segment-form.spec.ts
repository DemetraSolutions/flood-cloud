import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { backend, errorBody, settle as tick } from '../../../testing/api';
import { answerGuides } from '../../../testing/stats';
import {
  CRM_GROUP,
  CRM_SEGMENT,
  CRM_TAG,
  crmFilter,
  crmSegment,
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
import { CrmSegmentDefinition } from './crm-definitions.types';
import { CrmSegmentForm } from './crm-segment-form';
import { CrmShell } from './crm-shell';

const LIST = `/groups/${CRM_GROUP}/crm/segments`;
const NEW = `${LIST}/new`;
const L = {
  name: 'CRM.SEGMENTS.FIELD.NAME',
  description: 'CRM.SEGMENTS.FIELD.DESCRIPTION',
  value: 'CRM.RULES.VALUE',
  measure: 'CRM.RULES.MEASURE_LABEL',
  tag: 'CRM.RULES.TAG',
};
const VISITS_5 = crmFilter({ measure: 'visits', operator: 'gte', value: 5, window: '30d' });

const fail = (code: string, status: number, details?: { field: string; issue: string }[]) =>
  [errorBody(code, details), { status, statusText: 'x' }] as const;

/** Opens the form of a new segment, or of an existing one (`segment`), read with the version `etag`. */
async function open(
  options: {
    segment?: CrmSegmentDefinition | 'skip';
    etag?: string | null;
    id?: string;
    guides?: Guide[];
  } = {},
) {
  emulateNativeDialog();
  const editing = options.segment !== undefined;
  const id =
    options.id ?? (editing && options.segment !== 'skip' ? options.segment!.id : CRM_SEGMENT);
  const page = await openCrm(editing ? `${LIST}/${id}` : NEW, {
    permissions: ['crm:read', 'crm:manage'],
    definitions: { tags: [crmTag()] },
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
  const answerSegment = async (
    segment: CrmSegmentDefinition = options.segment as CrmSegmentDefinition,
    etag: string | null = options.etag === undefined ? '"v1"' : options.etag,
  ) => {
    backend()
      .expectOne(crmUrl(`segments/${id}`))
      .flush({ data: segment }, etag === null ? {} : { headers: { ETag: etag } });
    await view();
  };
  if (editing && options.segment !== 'skip') {
    await answerSegment();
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
  /** Ticks (or unticks) the checkbox of an enum value of the condition editor. */
  const tickValue = async (label: string) => {
    const box = [...content().querySelectorAll('fc-checkbox label')]
      .find((l) => squash(l) === label)!
      .closest('fc-checkbox')!
      .querySelector('input')!;
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change'));
    await view();
  };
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
    answerSegment,
    type,
    submit,
    toasts,
    formError,
    button,
    dialogButton,
    click,
    tickValue,
    settleOnList,
    error: (label: string) => errorOf(scope, label),
    control: (label: string) => findControl(scope, label),
    title: () => content().querySelector('h2')?.textContent?.trim(),
    measures: () =>
      [...(findControl(scope, L.measure) as HTMLSelectElement).options].map((o) => o.value),
  };
}

afterEach(() => {
  answerGuides();
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('CrmSegmentForm: a new segment', () => {
  it('puts the submit button in the action bar of the page', async () => {
    const { content } = await open();
    expect(content().querySelector('fc-action-bar button[type=submit]')).not.toBeNull();
  });

  it('starts empty with one condition, no delete, and offers the measures only a segment may use', async () => {
    const { title, control, button, content, measures, router } = await open();
    expect(title()).toBe('CRM.SEGMENTS.NEW');
    expect((control(L.name) as HTMLInputElement).value).toBe('');
    expect(content().querySelectorAll('fieldset.condition')).toHaveLength(1);
    expect(measures()).toEqual(
      expect.arrayContaining(['visits', 'rfmSegment', 'margin', 'tag', 'status']),
    );
    expect(button('CRM.SEGMENTS.DELETE.ACTION')).toBeUndefined();
    expect(button('CRM.SEGMENTS.CREATE')).toBeDefined();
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
    const { submit, error, type } = await open();
    await submit();
    expect(error(L.name)).toBe('FORM.ISSUE.REQUIRED');
    await type(L.name, 'x'.repeat(61));
    await type(L.description, 'y'.repeat(201));
    await submit();
    expect(error(L.name)).toBe('FORM.ISSUE.MAX_LENGTH');
    expect(error(L.description)).toBe('FORM.ISSUE.MAX_LENGTH');
    await type(L.name, 'x'.repeat(60));
    expect(error(L.name)).toBe('');
  });

  it('creates a segment with an Idempotency-Key, says so and goes back to the list', async () => {
    const { type, submit, toasts, router, settleOnList } = await open();
    await type(L.name, ' Habitues ');
    await type(L.description, ' Chi viene spesso ');
    await type(L.value, '5');
    await submit();
    const sent = backend().expectOne(crmUrl('segments'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.request.body).toEqual({
      name: 'Habitues',
      description: 'Chi viene spesso',
      filter: VISITS_5,
    });
    sent.flush(
      { data: crmSegment() },
      { status: 201, statusText: 'Created', headers: { ETag: '"v1"' } },
    );
    await settleOnList();
    expect(toasts()).toEqual(['success: CRM.SEGMENTS.CREATED']);
    expect(router.url).toBe(LIST);
  });

  it('omits an empty description', async () => {
    const { type, submit, settleOnList } = await open();
    await type(L.name, 'Habitues');
    await type(L.value, '5');
    await submit();
    const sent = backend().expectOne(crmUrl('segments'));
    expect(sent.request.body).toEqual({ name: 'Habitues', filter: VISITS_5 });
    sent.flush({ data: crmSegment() }, { status: 201, statusText: 'Created' });
    await settleOnList();
  });

  it('writes the conditions only a segment may use: RFM segment, margin and tag', async () => {
    const { type, submit, tickValue, content, settleOnList, error } = await open();
    await type(L.name, 'Misto');
    await type(L.measure, 'rfmSegment');
    expect(content().textContent).toContain('CRM.SEGMENT.champions');
    await tickValue('CRM.SEGMENT.loyal');
    await tickValue('CRM.SEGMENT.champions');
    await type(L.measure, 'margin');
    await type(L.value, '10,5');
    await type(L.measure, 'tag');
    await submit();
    expect(error(L.tag)).toBe('FORM.ISSUE.REQUIRED');
    await type(L.tag, CRM_TAG);
    await submit();
    const sent = backend().expectOne(crmUrl('segments'));
    expect(sent.request.body).toEqual({
      name: 'Misto',
      filter: crmFilter({ measure: 'tag', operator: 'has', param: CRM_TAG }),
    });
    sent.flush({ data: crmSegment() }, { status: 201, statusText: 'Created' });
    await settleOnList();
  });

  it('does not send a segment with a condition that was added and left empty', async () => {
    const { type, submit, content } = await open();
    await type(L.name, 'Misto');
    await type(L.value, '5');
    const add = [...content().querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => squash(b) === 'CRM.RULES.ADD_CONDITION',
    )!;
    add.click();
    await tick();
    await submit();
    expect(content().textContent).toContain('CRM.SEGMENTS.CONDITIONS_INVALID');
    backend().expectNone(crmUrl('segments'));
  });

  it('shows the conditions that are wrong, without asking the server, and says so in the form', async () => {
    const { type, submit, error, formError } = await open();
    await type(L.name, 'Habitues');
    expect(error(L.value)).toBe('');
    await submit();
    expect(error(L.value)).toBe('FORM.ISSUE.REQUIRED');
    expect(formError()).toBe('CRM.SEGMENTS.CONDITIONS_INVALID');
    backend().expectNone(crmUrl('segments'));
  });

  it('reuses the key when the same request is retried and takes a new one when it changes', async () => {
    const { type, submit, formError, view } = await open();
    await type(L.name, 'Habitues');
    await type(L.value, '5');
    await submit();
    const first = backend().expectOne(crmUrl('segments'));
    const key = first.request.headers.get('Idempotency-Key');
    first.flush(...fail('INTERNAL_ERROR', 500));
    await view();
    expect(formError()).toBe('ERRORS.API.INTERNAL_ERROR');
    await submit();
    const retry = backend().expectOne(crmUrl('segments'));
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush(...fail('INTERNAL_ERROR', 500));
    await view();
    await type(L.name, 'Habitues 2');
    await submit();
    const changed = backend().expectOne(crmUrl('segments'));
    expect(changed.request.headers.get('Idempotency-Key')).not.toBe(key);
    changed.flush(...fail('INTERNAL_ERROR', 500));
    await view();
  });

  it('puts the 422 on the field and on the condition that have the problem', async () => {
    const { type, submit, view, error, formError } = await open();
    await type(L.name, 'Habitues');
    await type(L.value, '5');
    await submit();
    backend()
      .expectOne(crmUrl('segments'))
      .flush(
        ...fail('VALIDATION_ERROR', 422, [
          { field: 'name', issue: 'maximum' },
          { field: 'name', issue: 'required' },
          { field: 'filter.groups[0].conditions[0].value', issue: 'maximum' },
          { field: 'filter.groups[0].conditions[0].value', issue: 'required' },
        ]),
      );
    await view();
    expect(error(L.name)).toBe('FORM.ISSUE.MAXIMUM');
    expect(error(L.value)).toBe('FORM.ISSUE.MAXIMUM');
    expect(formError()).toBeNull();
  });

  it('says it in the form when a problem belongs to no field, and without details', async () => {
    const { type, submit, view, formError } = await open();
    await type(L.name, 'Habitues');
    await type(L.value, '5');
    await submit();
    backend()
      .expectOne(crmUrl('segments'))
      .flush(
        ...fail('VALIDATION_ERROR', 422, [
          { field: 'filter.groups', issue: 'maximum' },
          { field: 'bogus', issue: 'invalid' },
        ]),
      );
    await view();
    expect(formError()).toBe('CRM.SEGMENTS.INVALID');
    await type(L.value, '6');
    await submit();
    backend()
      .expectOne(crmUrl('segments'))
      .flush(...fail('VALIDATION_ERROR', 422));
    await view();
    expect(formError()).toBe('CRM.SEGMENTS.INVALID');
  });

  it('shows the other failures, and a 409 offers to read again', async () => {
    const { type, submit, view, formError, button } = await open();
    await type(L.name, 'Habitues');
    await type(L.value, '5');
    await submit();
    backend()
      .expectOne(crmUrl('segments'))
      .flush(...fail('CONFLICT', 409));
    await view();
    expect(formError()).toBe('ERRORS.API.CONFLICT');
    expect(button('CRM.SEGMENTS.RELOAD')).toBeDefined();
    await submit();
    backend()
      .expectOne(crmUrl('segments'))
      .flush(...fail('FORBIDDEN', 403));
    await view();
    expect(formError()).toBe('ERRORS.API.FORBIDDEN');
    expect(button('CRM.SEGMENTS.RELOAD')).toBeUndefined();
  });
});

describe('CrmSegmentForm: before the catalog is read', () => {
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
    const form = harness.routeDebugElement!.query(By.directive(CrmSegmentForm))
      .componentInstance as { filterDraft(): unknown };
    expect(form.filterDraft()).toBeNull();
    open$.set(true);
    await view();
    expect(content().querySelector('form')).not.toBeNull();
    expect(form.filterDraft()).not.toBeNull();
  });

  it('draws no editor while the conditions are gone', async () => {
    const { content, view, harness } = await open();
    expect(content().querySelector('fc-crm-condition-editor')).not.toBeNull();
    const form = harness.routeDebugElement!.query(By.directive(CrmSegmentForm))
      .componentInstance as { filterDraft: { set(value: null): void } };
    form.filterDraft.set(null);
    await view();
    expect(content().querySelector('fc-crm-condition-editor')).toBeNull();
  });
});

describe('CrmSegmentForm: preview of a filter', () => {
  async function filled() {
    const page = await open();
    await page.type(L.name, 'Habitues');
    await page.type(L.value, '5');
    return page;
  }

  it('puts the info buttons of the guides next to the titles of the conditions and of the preview', async () => {
    const guides = [crmGuide('crm.conditions'), crmGuide('crm.preview')];
    const { content, view } = await open({ guides });
    answerGuides(guides);
    await view();
    const heading = (id: string) =>
      content().querySelector(`section[aria-labelledby="${id}"] .heading`)!;
    expect(guideButton(heading('crm-segment-conditions'))).toBe(
      'STATS.GUIDE.READ {"title":"crm.conditions"}',
    );
    expect(guideButton(heading('crm-segment-preview'))).toBe(
      'STATS.GUIDE.READ {"title":"crm.preview"}',
    );
  });

  it('says how many customers the filter finds today, with a sample, and writes nothing', async () => {
    const { button, click, content, view } = await filled();
    await click(button('CRM.SEGMENTS.PREVIEW.RUN'));
    const sent = backend().expectOne(crmUrl('segments/preview'));
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual({ filter: VISITS_5 });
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
      'CRM.SEGMENTS.PREVIEW.COUNT {"count":42}',
    );
    expect([...content().querySelectorAll('.preview li')].map((li) => squash(li))).toEqual([
      'Mario Rossi',
      'CRM.CUSTOMERS.UNNAMED',
    ]);
  });

  it('drops the preview when the filter changes', async () => {
    const { button, click, content, view, type } = await filled();
    await click(button('CRM.SEGMENTS.PREVIEW.RUN'));
    backend()
      .expectOne(crmUrl('segments/preview'))
      .flush({ data: { count: 0, sample: [] } });
    await view();
    expect(content().querySelector('.preview [role=status]')).not.toBeNull();
    expect(content().querySelector('.preview li')).toBeNull();
    await type(L.value, '6');
    expect(content().querySelector('.preview [role=status]')).toBeNull();
  });

  it('shows the failure of a preview and clears it on the next', async () => {
    const { button, click, content, view } = await filled();
    await click(button('CRM.SEGMENTS.PREVIEW.RUN'));
    backend()
      .expectOne(crmUrl('segments/preview'))
      .flush(...fail('INTERNAL_ERROR', 500));
    await view();
    expect(content().querySelector('.preview fc-form-error')!.textContent).toContain(
      'ERRORS.API.INTERNAL_ERROR',
    );
    await click(button('CRM.SEGMENTS.PREVIEW.RUN'));
    expect(content().querySelector('.preview fc-form-error')).toBeNull();
    backend()
      .expectOne(crmUrl('segments/preview'))
      .flush({ data: { count: 1, sample: [] } });
    await view();
  });

  it('does not ask the server while the conditions have problems', async () => {
    const { button, click, error, type } = await filled();
    await type(L.value, '');
    await click(button('CRM.SEGMENTS.PREVIEW.RUN'));
    expect(error(L.value)).toBe('FORM.ISSUE.REQUIRED');
    backend().expectNone(crmUrl('segments/preview'));
  });
});

describe('CrmSegmentForm: an existing segment', () => {
  it('shows the loading state until the segment is read', async () => {
    const { content, answerSegment } = await open({ segment: 'skip', id: CRM_SEGMENT });
    expect(content().querySelector('p[role=status]')!.textContent).toContain('COMMON.LOADING');
    await answerSegment(crmSegment());
    expect(content().querySelector('p[role=status]')).toBeNull();
  });

  it('shows the segment with its filter', async () => {
    const { control, title, button, content } = await open({ segment: crmSegment() });
    expect(title()).toBe('CRM.SEGMENTS.EDIT');
    expect((control(L.name) as HTMLInputElement).value).toBe('Campioni');
    expect((control(L.description) as unknown as HTMLTextAreaElement).value).toBe(
      'I clienti migliori',
    );
    expect(
      (content().querySelector('fc-checkbox input:checked') as HTMLInputElement).closest(
        'fc-checkbox',
      )!.textContent,
    ).toContain('CRM.SEGMENT.champions');
    expect(button('COMMON.SAVE')).toBeDefined();
    expect(button('CRM.SEGMENTS.DELETE.ACTION')).toBeDefined();
  });

  it('sends only what changed, with the version read in If-Match', async () => {
    const { type, submit, tickValue, toasts, router, settleOnList } = await open({
      segment: crmSegment(),
      etag: '"v7"',
    });
    await type(L.name, 'Campionissimi');
    await type(L.description, '');
    await tickValue('CRM.SEGMENT.loyal');
    await submit();
    const sent = backend().expectOne(crmUrl(`segments/${CRM_SEGMENT}`));
    expect(sent.request.method).toBe('PATCH');
    expect(sent.request.headers.get('If-Match')).toBe('"v7"');
    expect(sent.request.body).toEqual({
      name: 'Campionissimi',
      description: null,
      filter: crmFilter({ measure: 'rfmSegment', operator: 'in', value: ['champions', 'loyal'] }),
    });
    sent.flush({ data: crmSegment({ name: 'Campionissimi' }) }, { headers: { ETag: '"v8"' } });
    await settleOnList();
    expect(toasts()).toEqual(['success: CRM.SEGMENTS.SAVED']);
    expect(router.url).toBe(LIST);
  });

  it('sends a description that was added, and no If-Match when the server gave no version', async () => {
    const { type, submit, settleOnList } = await open({
      segment: crmSegment({ description: null }),
      etag: null,
    });
    await type(L.description, 'Nuova');
    await submit();
    const sent = backend().expectOne(crmUrl(`segments/${CRM_SEGMENT}`));
    expect(sent.request.headers.has('If-Match')).toBe(false);
    expect(sent.request.body).toEqual({ description: 'Nuova' });
    sent.flush({ data: crmSegment({ description: 'Nuova' }) });
    await settleOnList();
  });

  it('sends nothing, and stays, when nothing changed', async () => {
    const { submit, router, toasts } = await open({ segment: crmSegment() });
    await submit();
    backend().expectNone(crmUrl(`segments/${CRM_SEGMENT}`));
    expect(router.url).toBe(`${LIST}/${CRM_SEGMENT}`);
    expect(toasts()).toEqual([]);
  });

  it('asks to read again after a 412, and reads the segment and the definitions again', async () => {
    const {
      type,
      submit,
      view,
      formError,
      button,
      click,
      answerSegment,
      flushDefinitions,
      control,
    } = await open({ segment: crmSegment(), etag: '"v1"' });
    await type(L.name, 'Mio');
    await submit();
    backend()
      .expectOne(crmUrl(`segments/${CRM_SEGMENT}`))
      .flush(...fail('PRECONDITION_FAILED', 412));
    await view();
    expect(formError()).toBe('CRM.SEGMENTS.STALE');
    await click(button('CRM.SEGMENTS.RELOAD'));
    expect(formError()).toBeNull();
    await answerSegment(crmSegment({ name: 'Da altri' }), '"v2"');
    await flushDefinitions();
    expect((control(L.name) as HTMLInputElement).value).toBe('Da altri');
    await type(L.name, 'Mia');
    await submit();
    const retry = backend().expectOne(crmUrl(`segments/${CRM_SEGMENT}`));
    expect(retry.request.headers.get('If-Match')).toBe('"v2"');
    retry.flush(...fail('INTERNAL_ERROR', 500));
    await view();
  });

  describe('delete', () => {
    it('asks first, then deletes with the version, says so and goes back to the list', async () => {
      const { button, click, dialogButton, toasts, router, content, settleOnList } = await open({
        segment: crmSegment(),
        etag: '"v4"',
      });
      await click(button('CRM.SEGMENTS.DELETE.ACTION'));
      expect(content().querySelector('dialog[open]')!.textContent).toContain(
        'CRM.SEGMENTS.DELETE.CONFIRM {"name":"Campioni"}',
      );
      await click(dialogButton('CRM.SEGMENTS.DELETE.ACTION'));
      const sent = backend().expectOne(crmUrl(`segments/${CRM_SEGMENT}`));
      expect(sent.request.method).toBe('DELETE');
      expect(sent.request.headers.get('If-Match')).toBe('"v4"');
      sent.flush(null, { status: 204, statusText: 'No Content' });
      await settleOnList();
      expect(toasts()).toEqual(['success: CRM.SEGMENTS.DELETED']);
      expect(router.url).toBe(LIST);
    });

    it('does nothing when the user cancels', async () => {
      const { button, click, dialogButton, content } = await open({ segment: crmSegment() });
      await click(button('CRM.SEGMENTS.DELETE.ACTION'));
      await click(dialogButton('COMMON.CANCEL'));
      expect(content().querySelector('dialog[open]')).toBeNull();
    });

    it('says the segment was changed after it was read on a 412', async () => {
      const { button, click, dialogButton, view, formError, content } = await open({
        segment: crmSegment(),
      });
      await click(button('CRM.SEGMENTS.DELETE.ACTION'));
      await click(dialogButton('CRM.SEGMENTS.DELETE.ACTION'));
      backend()
        .expectOne(crmUrl(`segments/${CRM_SEGMENT}`))
        .flush(...fail('PRECONDITION_FAILED', 412));
      await view();
      expect(formError()).toBe('CRM.SEGMENTS.STALE');
      expect(button('CRM.SEGMENTS.RELOAD')).toBeDefined();
      expect(content().querySelector('dialog[open]')).toBeNull();
    });

    it('shows any other failure and lets the user try again', async () => {
      const { button, click, dialogButton, view, formError } = await open({
        segment: crmSegment(),
      });
      await click(button('CRM.SEGMENTS.DELETE.ACTION'));
      await click(dialogButton('CRM.SEGMENTS.DELETE.ACTION'));
      backend()
        .expectOne(crmUrl(`segments/${CRM_SEGMENT}`))
        .flush(...fail('INTERNAL_ERROR', 500));
      await view();
      expect(formError()).toBe('ERRORS.API.INTERNAL_ERROR');
      expect(button('CRM.SEGMENTS.RELOAD')).toBeUndefined();
      expect(button('CRM.SEGMENTS.DELETE.ACTION')!.disabled).toBe(false);
    });
  });
});

describe('CrmSegmentForm: when the segment cannot be read', () => {
  it('shows the failure with its request id and reads again on retry', async () => {
    const { content, view, click, button, answerSegment, flushDefinitions } = await open({
      segment: 'skip',
      id: CRM_SEGMENT,
    });
    backend()
      .expectOne(crmUrl(`segments/${CRM_SEGMENT}`))
      .flush(errorBody('NOT_FOUND'), {
        status: 404,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-9' },
      });
    await view();
    const state = content().querySelector('fc-error-state')!;
    expect(state.textContent).toContain('CRM.SEGMENTS.LOAD_ERROR');
    expect(state.textContent).toContain('ERRORS.API.NOT_FOUND');
    expect(state.textContent).toContain('req-9');
    expect(content().querySelector('a[href$="/crm/segments"]')).not.toBeNull();
    await click(button('COMMON.RETRY'));
    await answerSegment(crmSegment());
    await flushDefinitions();
    expect(content().querySelector('fc-error-state')).toBeNull();
    expect(content().querySelector('form')).not.toBeNull();
  });

  it('shows the generic message for a failure that is not an API error, without a request id', async () => {
    const { content, view } = await open({ segment: 'skip', id: CRM_SEGMENT });
    backend()
      .expectOne(crmUrl(`segments/${CRM_SEGMENT}`))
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
