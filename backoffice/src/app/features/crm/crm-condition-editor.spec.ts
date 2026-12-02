import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { crmCatalog, crmTag } from '../../../testing/crm';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { CrmConditionEditor } from './crm-condition-editor';
import {
  ConditionDraft,
  conditionOn,
  emptyFilter,
  FilterDraft,
  FilterMode,
  measureOf,
} from './crm-condition-model';
import { CatalogMeasure, CrmTag, RuleCatalog } from './crm-definitions.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

@Component({
  imports: [CrmConditionEditor],
  template: `<fc-crm-condition-editor
    [(draft)]="draft"
    [catalog]="catalog()"
    [mode]="mode()"
    [groupId]="groupId"
    [tags]="tags()"
    [issues]="issues()"
    [disabled]="disabled()"
  />`,
})
class Host {
  readonly draft = signal<FilterDraft>({ match: 'all', groups: [] });
  readonly catalog = signal<RuleCatalog>(crmCatalog());
  readonly mode = signal<FilterMode>('segment');
  readonly groupId = GROUP;
  readonly tags = signal<readonly CrmTag[]>([]);
  readonly issues = signal<Readonly<Record<string, string>>>({});
  readonly disabled = signal(false);
}

const pick = (id: string, catalog = crmCatalog()) => measureOf(catalog, id) as CatalogMeasure;
const on = (id: string, over: Partial<ConditionDraft> = {}, catalog = crmCatalog()) => ({
  ...conditionOn(catalog, pick(id, catalog)),
  ...over,
});
const group = (...conditions: ConditionDraft[]) => ({ match: 'all' as const, conditions });

interface Setup {
  draft?: FilterDraft;
  catalog?: RuleCatalog;
  mode?: FilterMode;
  tags?: CrmTag[];
  issues?: Record<string, string>;
  disabled?: boolean;
  names?: () => Promise<Record<string, string>>;
}

async function render(setup: Setup = {}) {
  const lookup = vi.fn(async (_group: string, _kind: string, query: { q?: string }) => ({
    data: [
      { id: 'p1', name: `Caffe ${query.q ?? ''}`.trim() },
      { id: 'p2', name: 'Te' },
    ],
    page: { limit: 25, next: null },
  }));
  const lookupNames = vi.fn(
    setup.names ??
      (async (_group: string, _kind: string, ids: readonly string[]) =>
        Object.fromEntries(ids.map((id) => [id, `Prodotto ${id}`]))),
  );
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ReferenceApi, useValue: { lookup, lookupNames } },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture: ComponentFixture<Host> = TestBed.createComponent(Host);
  const host = fixture.componentInstance;
  const catalog = setup.catalog ?? crmCatalog();
  host.catalog.set(catalog);
  host.mode.set(setup.mode ?? 'segment');
  host.draft.set(setup.draft ?? emptyFilter(catalog, setup.mode ?? 'segment'));
  host.tags.set(setup.tags ?? []);
  host.issues.set(setup.issues ?? {});
  host.disabled.set(setup.disabled ?? false);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  };
  await view();
  const controlsOf = (label: string) =>
    [...root.querySelectorAll('label')]
      .filter((one) => one.textContent?.trim() === label)
      .map((one) => root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${one.htmlFor}`)!);
  const choose = async (label: string, value: string, at = 0) => {
    const control = controlsOf(label)[at] as HTMLSelectElement;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const type = async (label: string, text: string, at = 0) => {
    const control = controlsOf(label)[at];
    control.value = text;
    control.dispatchEvent(new Event('input'));
    await view();
  };
  const button = (name: string, at = 0) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].filter((one) =>
      (one.textContent + (one.getAttribute('aria-label') ?? '')).includes(name),
    )[at];
  const click = async (name: string, at = 0) => {
    button(name, at).click();
    await view();
  };
  const alerts = () => [...root.querySelectorAll('[role=alert]')].map((one) => one.textContent!.trim());
  return { fixture, host, root, lookup, lookupNames, view, controlsOf, choose, type, button, click, alerts };
}

describe('CrmConditionEditor structure', () => {
  it('shows a group with its condition, the caps and no top match with a single group', async () => {
    const { root, controlsOf } = await render();
    expect(root.querySelectorAll('fieldset.group')).toHaveLength(1);
    expect(root.querySelector('legend')?.textContent).toContain('CRM.RULES.GROUP {"number":1}');
    expect(controlsOf('CRM.RULES.TOP_MATCH')).toHaveLength(0);
    expect(controlsOf('CRM.RULES.GROUP_MATCH')).toHaveLength(1);
    expect(root.querySelector('.note')?.textContent).toContain('{"conditions":20,"groups":5}');
    expect(root.querySelector('legend.visually-hidden')?.textContent).toContain(
      'CRM.RULES.CONDITION {"group":1,"number":1}',
    );
  });

  it('shows the top match with several groups and changes it', async () => {
    const catalog = crmCatalog();
    const { host, controlsOf, choose } = await render({
      draft: { match: 'all', groups: [group(on('visits')), group(on('sales'))] },
    });
    expect(controlsOf('CRM.RULES.TOP_MATCH')).toHaveLength(1);
    await choose('CRM.RULES.TOP_MATCH', 'any');
    expect(host.draft().match).toBe('any');
    expect(catalog.limits['groups']).toBe(5);
  });

  it('changes the match of one group', async () => {
    const { host, choose } = await render({
      draft: { match: 'all', groups: [group(on('visits')), group(on('sales'))] },
    });
    await choose('CRM.RULES.GROUP_MATCH', 'any', 1);
    expect(host.draft().groups.map((one) => one.match)).toEqual(['all', 'any']);
  });

  it('adds a condition to a group and a group to the filter', async () => {
    const { host, click, root } = await render();
    await click('CRM.RULES.ADD_CONDITION');
    expect(host.draft().groups[0].conditions).toHaveLength(2);
    await click('CRM.RULES.ADD_GROUP');
    expect(host.draft().groups).toHaveLength(2);
    expect(host.draft().groups[1].conditions).toHaveLength(1);
    expect(root.querySelectorAll('fieldset.group')).toHaveLength(2);
  });

  it('stops adding conditions at the cap of conditions', async () => {
    const catalog = crmCatalog({ limits: { ...crmCatalog().limits, conditions: 2, groups: 5 } });
    const { button, click, host } = await render({
      catalog,
      draft: { match: 'all', groups: [group(on('visits', {}, catalog))] },
    });
    expect(button('CRM.RULES.ADD_CONDITION').disabled).toBe(false);
    expect(button('CRM.RULES.ADD_GROUP').disabled).toBe(false);
    await click('CRM.RULES.ADD_CONDITION');
    expect(button('CRM.RULES.ADD_CONDITION').disabled).toBe(true);
    expect(button('CRM.RULES.ADD_GROUP').disabled).toBe(true);
    expect(host.draft().groups[0].conditions).toHaveLength(2);
  });

  it('stops adding groups at the cap of groups', async () => {
    const catalog = crmCatalog({ limits: { ...crmCatalog().limits, conditions: 20, groups: 2 } });
    const { button, click } = await render({
      catalog,
      draft: { match: 'all', groups: [group(on('visits', {}, catalog))] },
    });
    await click('CRM.RULES.ADD_GROUP');
    expect(button('CRM.RULES.ADD_GROUP').disabled).toBe(true);
    expect(button('CRM.RULES.ADD_CONDITION').disabled).toBe(false);
  });

  it('cannot remove the only condition, but can remove one of two', async () => {
    const { button, click, host } = await render();
    expect(button('CRM.RULES.REMOVE_CONDITION')).toBeUndefined();
    await click('CRM.RULES.ADD_CONDITION');
    expect(host.draft().groups[0].conditions).toHaveLength(2);
    await click('CRM.RULES.REMOVE_CONDITION', 0);
    expect(host.draft().groups[0].conditions).toHaveLength(1);
    expect(button('CRM.RULES.REMOVE_CONDITION')).toBeUndefined();
  });

  it('removes a group when its last condition is removed, keeping the others', async () => {
    const { host, click } = await render({
      draft: { match: 'all', groups: [group(on('visits')), group(on('sales'), on('revenue'))] },
    });
    await click('CRM.RULES.REMOVE_CONDITION', 0);
    expect(host.draft().groups).toHaveLength(1);
    expect(host.draft().groups[0].conditions.map((one) => one.measure)).toEqual(['sales', 'revenue']);
  });
});

describe('CrmConditionEditor conditions', () => {
  const ids = (control: HTMLElement) =>
    [...control.querySelectorAll('option')].map((one) => one.getAttribute('value'));

  it('offers a rule only the measures of a rule', async () => {
    const { controlsOf } = await render({ mode: 'rule' });
    const rule = ids(controlsOf('CRM.RULES.MEASURE_LABEL')[0]);
    expect(rule).toContain('visits');
    expect(rule).not.toContain('rfmSegment');
  });

  it('keeps the measure a loaded condition has even if a rule may not pick it again', async () => {
    const { controlsOf } = await render({
      mode: 'rule',
      draft: { match: 'all', groups: [group(on('rfmSegment', { values: ['lost'] }))] },
    });
    expect(ids(controlsOf('CRM.RULES.MEASURE_LABEL')[0])[0]).toBe('rfmSegment');
  });

  it('starts a new condition when the measure changes', async () => {
    const { host, choose, controlsOf } = await render({
      draft: { match: 'all', groups: [group(on('visits', { value: '5' }))] },
    });
    await choose('CRM.RULES.MEASURE_LABEL', 'status');
    expect(host.draft().groups[0].conditions[0]).toMatchObject({
      measure: 'status',
      operator: 'in',
      value: '',
      window: '',
    });
    expect(controlsOf('CRM.RULES.VALUES')).toHaveLength(0);
    expect(controlsOf('CRM.RULES.WINDOW_LABEL')).toHaveLength(0);
  });

  it('edits the window, the operator and the value of a number', async () => {
    const { host, choose, type, controlsOf } = await render({
      draft: { match: 'all', groups: [group(on('visits'))] },
    });
    expect(controlsOf('CRM.RULES.VALUE_TO')).toHaveLength(0);
    await choose('CRM.RULES.WINDOW_LABEL', '90d');
    await choose('CRM.RULES.OPERATOR_LABEL', 'between');
    await type('CRM.RULES.VALUE', '3');
    await type('CRM.RULES.VALUE_TO', '9');
    expect(host.draft().groups[0].conditions[0]).toMatchObject({
      window: '90d',
      operator: 'between',
      value: '3',
      valueTo: '9',
    });
  });

  it('shows only the windows the group allows', async () => {
    const { controlsOf } = await render({
      catalog: crmCatalog({ windows: ['30d'] }),
      draft: { match: 'all', groups: [group(on('visits', {}, crmCatalog({ windows: ['30d'] })))] },
    });
    const options = [...controlsOf('CRM.RULES.WINDOW_LABEL')[0].querySelectorAll('option')];
    expect(options.map((one) => one.getAttribute('value'))).toEqual(['30d']);
  });

  it('hides the window select when no window fits the measure', async () => {
    const { controlsOf } = await render({
      catalog: crmCatalog({ windows: [] }),
      draft: { match: 'all', groups: [group(on('visits', {}, crmCatalog({ windows: [] })))] },
    });
    expect(controlsOf('CRM.RULES.WINDOW_LABEL')).toHaveLength(0);
  });

  it('picks the values of an enum with their labels, one at a time', async () => {
    const { host, root, view } = await render({
      draft: {
        match: 'all',
        groups: [group(on('status'), on('rfmSegment'))],
      },
    });
    const labels = [...root.querySelectorAll('fieldset.values label')].map((one) => one.textContent!.trim());
    expect(labels).toEqual([
      'CRM.STATUS.new',
      'CRM.STATUS.returning',
      'CRM.STATUS.dormant',
      'CRM.SEGMENT.champions',
      'CRM.SEGMENT.loyal',
      'CRM.SEGMENT.lost',
    ]);
    const boxes = () => [...root.querySelectorAll<HTMLInputElement>('fieldset.values input')];
    const toggle = async (index: number, on: boolean) => {
      boxes()[index].checked = on;
      boxes()[index].dispatchEvent(new Event('change'));
      await view();
    };
    await toggle(0, true);
    await toggle(2, true);
    expect(host.draft().groups[0].conditions[0].values).toEqual(['new', 'dormant']);
    await toggle(0, false);
    expect(host.draft().groups[0].conditions[0].values).toEqual(['dormant']);
    await toggle(0, true);
    expect(host.draft().groups[0].conditions[0].values).toEqual(['dormant', 'new']);
    await toggle(2, false);
    expect(host.draft().groups[0].conditions[0].values).toEqual(['new']);
    expect(boxes()[0].checked).toBe(true);
    expect(boxes()[1].checked).toBe(false);
  });

  it('writes the values of an enum without a label prefix as they are', async () => {
    const catalog = crmCatalog();
    const custom: CatalogMeasure = {
      ...pick('status', catalog),
      id: 'other',
      values: ['x', 'y'],
    };
    const wide = crmCatalog({ measures: [...catalog.measures, custom] });
    const { root } = await render({
      catalog: wide,
      draft: { match: 'all', groups: [group(on('other', {}, wide))] },
    });
    const labels = [...root.querySelectorAll('fieldset.values label')].map((one) => one.textContent!.trim());
    expect(labels).toEqual(['x', 'y']);
  });

  it('shows no value to pick for an enum with no values in the catalog', async () => {
    const catalog = crmCatalog();
    const bare: CatalogMeasure = { ...pick('status', catalog), id: 'bare', values: undefined };
    const wide = crmCatalog({ measures: [...catalog.measures, bare] });
    const { root } = await render({
      catalog: wide,
      draft: { match: 'all', groups: [group(on('bare', {}, wide))] },
    });
    expect(root.querySelectorAll('fieldset.values input')).toHaveLength(0);
  });

  it('answers a yes or no condition with a select', async () => {
    const { host, choose, controlsOf } = await render({
      draft: { match: 'all', groups: [group(on('hasCard', { operator: 'is' }))] },
    });
    expect(controlsOf('CRM.RULES.ANSWER')).toHaveLength(1);
    expect(controlsOf('CRM.RULES.VALUE')).toHaveLength(0);
    await choose('CRM.RULES.ANSWER', 'no');
    expect(host.draft().groups[0].conditions[0].flag).toBe('no');
    await choose('CRM.RULES.ANSWER', 'yes');
    expect(host.draft().groups[0].conditions[0].flag).toBe('yes');
    await choose('CRM.RULES.ANSWER', 'other');
    expect(host.draft().groups[0].conditions[0].flag).toBe('yes');
  });

  it('picks a tag for a condition on tags', async () => {
    const tags = [crmTag(), crmTag({ id: 'tag-2', name: 'Fedele' })];
    const { host, choose, controlsOf } = await render({
      tags,
      draft: { match: 'all', groups: [group(on('tag', { operator: 'has' }))] },
    });
    const control = controlsOf('CRM.RULES.TAG')[0];
    expect([...control.querySelectorAll('option')].map((one) => one.textContent!.trim())).toEqual([
      'CRM.RULES.TAG_PLACEHOLDER',
      'Amico',
      'Fedele',
    ]);
    await choose('CRM.RULES.TAG', 'tag-2');
    expect(host.draft().groups[0].conditions[0].param).toBe('tag-2');
  });
});

describe('CrmConditionEditor products', () => {
  const product = (param = '') => ({
    match: 'all' as const,
    groups: [group(on('productQuantity', { param }))],
  });

  it('searches the products of the group and keeps the one chosen', async () => {
    const { host, root, lookup, view, lookupNames } = await render({ draft: product() });
    const input = root.querySelector<HTMLInputElement>('input[role=combobox]')!;
    input.dispatchEvent(new Event('focus'));
    await view();
    expect(lookup).toHaveBeenCalledWith(GROUP, 'products', { q: '' });
    const options = [...root.querySelectorAll<HTMLElement>('[role=option]')];
    expect(options.map((one) => one.textContent!.trim())).toEqual(['Caffe', 'Te']);
    options[0].click();
    await view();
    expect(host.draft().groups[0].conditions[0].param).toBe('p1');
    expect(input.value).toBe('Caffe');
    // The name picked is known: it is never asked again.
    expect(lookupNames).not.toHaveBeenCalled();
  });

  it('clears the product', async () => {
    const { host, root, view } = await render({ draft: product('p1') });
    expect(root.querySelector<HTMLInputElement>('input[role=combobox]')!.value).toBe('Prodotto p1');
    root.querySelector<HTMLButtonElement>('.row button')!.click();
    await view();
    expect(host.draft().groups[0].conditions[0].param).toBe('');
  });

  it('shows the name of the product a loaded rule names, asking for it once', async () => {
    const { root, lookupNames, view, host } = await render({ draft: product('p9') });
    expect(lookupNames).toHaveBeenCalledTimes(1);
    expect(lookupNames).toHaveBeenCalledWith(GROUP, 'products', ['p9']);
    expect(root.querySelector<HTMLInputElement>('input[role=combobox]')!.value).toBe('Prodotto p9');
    host.draft.update((draft) => ({ ...draft, match: 'any' }));
    await view();
    expect(lookupNames).toHaveBeenCalledTimes(1);
  });

  it('leaves the picker empty when the names cannot be read, without asking again', async () => {
    const { root, lookupNames, view, host } = await render({
      draft: product('p9'),
      names: () => Promise.reject(new Error('down')),
    });
    expect(lookupNames).toHaveBeenCalledTimes(1);
    expect(root.querySelector<HTMLInputElement>('input[role=combobox]')!.value).toBe('');
    host.draft.update((draft) => ({ ...draft, match: 'any' }));
    await view();
    expect(lookupNames).toHaveBeenCalledTimes(1);
  });

  it('asks for no names when no condition names a product', async () => {
    const { lookupNames } = await render({
      draft: { match: 'all', groups: [group(on('visits'), on('productQuantity'))] },
    });
    expect(lookupNames).not.toHaveBeenCalled();
  });
});

describe('CrmConditionEditor issues and disabled', () => {
  it('shows the problems under the condition that has them', async () => {
    const { alerts, root } = await render({
      draft: {
        match: 'all',
        groups: [group(on('visits'), on('status'), on('productQuantity'), on('tag', { operator: 'has' }))],
      },
      issues: {
        'groups[0].conditions': 'Troppe condizioni',
        'groups[0].conditions[0].measure': 'misura',
        'groups[0].conditions[0].window': 'finestra',
        'groups[0].conditions[0].operator': 'operatore',
        'groups[0].conditions[0].value': 'valore',
        'groups[0].conditions[1].value': 'scegli',
        'groups[0].conditions[2].param': 'prodotto',
        'groups[0].conditions[3].param': 'tag',
      },
    });
    expect(alerts()).toEqual(['Troppe condizioni', 'scegli']);
    const errors = [...root.querySelectorAll('.error span')].map((one) => one.textContent!.trim());
    expect(errors).toEqual(
      expect.arrayContaining(['misura', 'finestra', 'operatore', 'valore', 'prodotto', 'tag']),
    );
  });

  it('shows no alert when there is no problem', async () => {
    const { alerts } = await render();
    expect(alerts()).toEqual([]);
  });

  it('is read only when disabled', async () => {
    const { root, button, controlsOf } = await render({
      disabled: true,
      draft: {
        match: 'all',
        groups: [group(on('visits'), on('status')), group(on('hasCard', { operator: 'is' }))],
      },
    });
    expect(button('CRM.RULES.ADD_CONDITION')).toBeUndefined();
    expect(button('CRM.RULES.ADD_GROUP')).toBeUndefined();
    expect(button('CRM.RULES.REMOVE_CONDITION')).toBeUndefined();
    expect(controlsOf('CRM.RULES.TOP_MATCH')[0].disabled).toBe(true);
    expect(controlsOf('CRM.RULES.VALUE')[0].disabled).toBe(true);
    expect(controlsOf('CRM.RULES.ANSWER')[0].disabled).toBe(true);
    expect(root.querySelector<HTMLInputElement>('fieldset.values input')!.disabled).toBe(true);
  });
});
