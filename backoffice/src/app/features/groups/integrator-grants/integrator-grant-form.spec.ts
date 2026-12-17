import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideApiTesting, settle } from '../../../../testing/api';
import { apiError, cleanUpEditor, renderEditor } from '../../../../testing/catalog-editor';
import { fakeAvailable, fakeGrant } from '../../../../testing/integrator-grants';
import { signIn } from '../../../../testing/session';
import { ReferenceApi, ReferenceItem } from '../../../core/reference/reference-api';
import { IntegratorGrantForm } from './integrator-grant-form';
import { AvailableIntegrator, IntegratorGrant } from './integrator-grant.types';

const F = 'INTEGRATOR_GRANTS.FORM';
const INTEGRATOR = `${F}.INTEGRATOR`;
const PASSWORD = 'INTEGRATORS.FORM.PASSWORD';
const ALL_PLACES = `${F}.ALL_PLACES`;
const BILLS = 'INTEGRATORS.PERMISSION.TABLEBILLS_READ.LABEL';
const PAYMENTS_READ = 'INTEGRATORS.PERMISSION.TABLEPAYMENTS_READ.LABEL';
const PAYMENTS_WRITE = 'INTEGRATORS.PERMISSION.TABLEPAYMENTS_WRITE.LABEL';
const SELECTED_PLACES = `${F}.SELECTED_PLACES`;
const REQUIRED = 'FORM.ISSUE.REQUIRED';

const FULL = fakeAvailable({ id: 'i1', name: 'Tavoli Facili', legalName: 'Tavoli Facili Srl' });
const BILLS_ONLY = fakeAvailable({
  id: 'i2',
  name: 'Solo Conti',
  legalName: 'Solo Conti Spa',
  termsVersion: '2026-02',
  maxPermissions: ['tableBills:read'],
});
const PLACES: ReferenceItem[] = [
  { id: 'p1', name: 'Centro' },
  { id: 'p2', name: 'Nord' },
];

async function render(
  inputs: {
    item?: IntegratorGrant | null;
    available?: AvailableIntegrator[];
    onBehalf?: boolean;
    places?: ReferenceItem[];
  } = {},
) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA' });
  const places = inputs.places ?? PLACES;
  vi.spyOn(ReferenceApi.prototype, 'places').mockImplementation(async () => ({
    data: places,
    page: { limit: 25, next: null },
  }));
  vi.spyOn(ReferenceApi.prototype, 'placeNames').mockImplementation(async () => ({
    p1: 'Centro',
    p2: 'Nord',
  }));
  const { places: _ignored, ...rest } = inputs;
  const rendered = await renderEditor<Record<string, unknown>, IntegratorGrantForm>(
    IntegratorGrantForm,
    { groupId: 'g1', available: [FULL, BILLS_ONLY], ...rest },
    async (fixture) => {
      await settle();
      fixture.detectChanges();
      await settle();
      fixture.detectChanges();
    },
  );
  const view = async () => {
    await settle();
    rendered.fixture.detectChanges();
    await settle();
    rendered.fixture.detectChanges();
  };
  const choose = async (id: string) => {
    await rendered.type(INTEGRATOR, id);
    await view();
  };
  const tick = async (label: string, on = true) => {
    await rendered.check(label, on);
    await view();
  };
  const submit = async () => {
    await rendered.submit();
    await view();
  };
  const labels = () =>
    [...rendered.root.querySelectorAll('label')].map((l) => l.textContent?.trim());
  const pickPlace = async (name: string, on = true) => {
    const box = [...rendered.root.querySelectorAll('li label')]
      .find((l) => l.textContent?.trim() === name)!
      .querySelector('input')!;
    box.checked = on;
    box.dispatchEvent(new Event('change'));
    await view();
  };
  const submitButton = () => rendered.root.querySelector<HTMLButtonElement>('button[type=submit]')!;
  return { ...rendered, view, choose, tick, submit, labels, pickPlace, submitButton };
}

afterEach(cleanUpEditor);

describe('IntegratorGrantForm: creation', () => {
  it('offers the available integrators and no permission until one is chosen', async () => {
    const { labels, root, control } = await render();
    const select = control(INTEGRATOR) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent?.trim())).toEqual([
      F + '.CHOOSE',
      'Tavoli Facili (Tavoli Facili Srl)',
      'Solo Conti (Solo Conti Spa)',
    ]);
    expect(labels()).not.toContain(BILLS);
    expect(root.textContent).toContain(`${F}.NO_INTEGRATOR`);
    expect(root.querySelector('dl.summary')).toBeNull();
  });

  it('shows only the permissions of the maximum of the chosen integrator, with its legal name and terms', async () => {
    const { labels, root, choose } = await render();
    await choose('i1');
    expect(labels()).toEqual(expect.arrayContaining([BILLS, PAYMENTS_READ, PAYMENTS_WRITE]));
    expect(root.querySelector('dl.summary')!.textContent).toContain('Tavoli Facili Srl');
    expect(root.querySelector('dl.summary')!.textContent).toContain('2026-01');
    await choose('i2');
    expect(labels()).toContain(BILLS);
    expect(labels()).not.toContain(PAYMENTS_READ);
    expect(labels()).not.toContain(PAYMENTS_WRITE);
    expect(root.querySelector('dl.summary')!.textContent).toContain('Solo Conti Spa');
    expect(root.querySelector('dl.summary')!.textContent).toContain('2026-02');
    expect(root.textContent).not.toContain(`${F}.NO_INTEGRATOR`);
  });

  it('emits the body for every place, without a password and without the on-behalf notice', async () => {
    const { saved, root, choose, tick, submit, labels } = await render();
    expect(root.querySelector('p.warning[role=note]')).toBeNull();
    expect(labels()).not.toContain(PASSWORD);
    await choose('i1');
    await tick(BILLS);
    await tick(PAYMENTS_READ);
    await submit();
    expect(saved).toEqual([
      { integratorId: 'i1', permissions: ['tableBills:read', 'tablePayments:read'], placeIds: null },
    ]);
  });

  it('ignores a permission ticked for an integrator that was then changed to one that cannot have it', async () => {
    const { saved, choose, tick, submit } = await render();
    await choose('i1');
    await tick(PAYMENTS_WRITE);
    await tick(BILLS);
    await choose('i2');
    await submit();
    expect(saved).toEqual([{ integratorId: 'i2', permissions: ['tableBills:read'], placeIds: null }]);
  });

  it('needs an integrator and at least one permission', async () => {
    const { saved, submit, error, root, choose } = await render();
    await submit();
    expect(saved).toEqual([]);
    expect(error(INTEGRATOR)).toBe(REQUIRED);
    await choose('i2');
    await submit();
    expect(saved).toEqual([]);
    expect(root.querySelector('.error[id^=fc-grant-permissions-error]')!.textContent).toContain(
      'FORM.ISSUE.REQUIRED',
    );
    expect(root.querySelector('fieldset')!.getAttribute('aria-describedby')).toBe(
      root.querySelector('.error[id^=fc-grant-permissions-error]')!.id,
    );
  });

  it('warns about payments only while the payment write is ticked', async () => {
    const { root, choose, tick } = await render();
    await choose('i1');
    expect(root.textContent).not.toContain(`${F}.PAYMENTS_WARNING`);
    await tick(PAYMENTS_WRITE);
    expect(root.querySelector('p.warning[role=status]')!.textContent).toContain(
      `${F}.PAYMENTS_WARNING`,
    );
    await tick(PAYMENTS_WRITE, false);
    expect(root.textContent).not.toContain(`${F}.PAYMENTS_WARNING`);
  });

  it('chooses between every place and a selection of at least one place', async () => {
    const { saved, root, choose, tick, submit, pickPlace, chosenPlaces } = await withPlaces();
    await choose('i2');
    await tick(BILLS);
    expect(root.textContent).not.toContain(SELECTED_PLACES);
    await tick(ALL_PLACES, false);
    expect(root.textContent).toContain(SELECTED_PLACES);
    await submit();
    expect(saved).toEqual([]);
    expect(root.textContent).toContain(REQUIRED);
    await pickPlace('Centro');
    await pickPlace('Nord');
    expect(chosenPlaces()).toEqual(['Centro', 'Nord']);
    await submit();
    expect(saved).toEqual([
      { integratorId: 'i2', permissions: ['tableBills:read'], placeIds: ['p1', 'p2'] },
    ]);
  });

  it('refuses more places than a grant can name', async () => {
    const many = Array.from({ length: 101 }, (_, index) => ({ id: `p${index}`, name: `Sede ${index}` }));
    const { saved, root, choose, tick, submit } = await render({ places: many });
    await choose('i2');
    await tick(BILLS);
    await tick(ALL_PLACES, false);
    for (const label of root.querySelectorAll('li label')) {
      const box = label.querySelector('input')!;
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    }
    await settle();
    await submit();
    expect(saved).toEqual([]);
    expect(root.textContent).toContain('FORM.ISSUE.TOO_MANY');
  });

  it('cancels', async () => {
    const { cancel, cancelled } = await render();
    cancel().click();
    expect(cancelled()).toBe(1);
  });

  it('keeps the creation open while saving', async () => {
    const { set, root } = await render();
    await set({ busy: true });
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')!.getAttribute('aria-busy')).toBe(
      'true',
    );
    expect(root.querySelector<HTMLButtonElement>('button')!.disabled).toBe(true);
  });
});

async function withPlaces() {
  const rendered = await render();
  const chosenPlaces = () =>
    [...rendered.root.querySelectorAll('ul.chosen li > span:first-child')].map((e) =>
      e.textContent?.trim(),
    );
  return { ...rendered, chosenPlaces };
}

describe('IntegratorGrantForm: focus', () => {
  it('marks every field as touched when it loses the focus', async () => {
    const { root, choose, tick, view } = await render({ onBehalf: true });
    await choose('i1');
    await tick(ALL_PLACES, false);
    const blurAll = () => {
      for (const el of root.querySelectorAll('input, select, textarea')) {
        el.dispatchEvent(new Event('blur'));
      }
    };
    blurAll();
    await view();
    expect(root.textContent).toContain(REQUIRED);
  });
});

describe('IntegratorGrantForm: on behalf of the customer', () => {
  it('tells the user the administrator will be told and asks the password', async () => {
    const { root, labels, choose, tick, submit, saved, type, error } = await render({ onBehalf: true });
    expect(root.querySelector('p.warning[role=note]')!.textContent).toContain(`${F}.ON_BEHALF`);
    expect(labels()).toContain(PASSWORD);
    await choose('i2');
    await tick(BILLS);
    await submit();
    expect(saved).toEqual([]);
    expect(error(PASSWORD)).toBe(REQUIRED);
    await type(PASSWORD, 'Secret-1234');
    await submit();
    expect(saved).toEqual([
      { integratorId: 'i2', permissions: ['tableBills:read'], placeIds: null, password: 'Secret-1234' },
    ]);
  });
});

describe('IntegratorGrantForm: modification', () => {
  const grant = fakeGrant({
    integratorId: 'i1',
    integratorName: 'Tavoli Facili',
    permissions: ['tableBills:read'],
    placeIds: ['p1'],
  });

  it('fixes the integrator, loads the grant and cannot be saved without changes', async () => {
    const { root, control, labels, submitButton } = await render({ item: grant });
    expect(root.querySelector('strong')!.textContent).toBe('Tavoli Facili');
    expect(labels()).not.toContain(INTEGRATOR);
    expect((control(BILLS) as HTMLInputElement).checked).toBe(true);
    expect((control(PAYMENTS_READ) as HTMLInputElement).checked).toBe(false);
    expect((control(ALL_PLACES) as HTMLInputElement).checked).toBe(false);
    expect(root.textContent).toContain('Centro');
    expect(submitButton().disabled).toBe(true);
    expect(submitButton().textContent?.trim()).toBe('COMMON.SAVE');
  });

  it('emits only what changed', async () => {
    const { saved, tick, submit, submitButton, pickPlace } = await render({ item: grant });
    await tick(PAYMENTS_READ);
    expect(submitButton().disabled).toBe(false);
    await submit();
    expect(saved).toEqual([{ permissions: ['tableBills:read', 'tablePayments:read'] }]);
    await tick(PAYMENTS_READ, false);
    await pickPlace('Nord');
    await submit();
    expect(saved[1]).toEqual({ placeIds: ['p1', 'p2'] });
    await tick(ALL_PLACES);
    await submit();
    expect(saved[2]).toEqual({ placeIds: null });
  });

  it('adds the password on behalf of the customer and not before something changed', async () => {
    const { saved, tick, submit, type, submitButton } = await render({ item: grant, onBehalf: true });
    expect(submitButton().disabled).toBe(true);
    await tick(PAYMENTS_READ);
    await type(PASSWORD, 'Secret-1234');
    await submit();
    expect(saved).toEqual([
      { permissions: ['tableBills:read', 'tablePayments:read'], password: 'Secret-1234' },
    ]);
  });

  it('keeps the permissions of the grant when its integrator is no longer available', async () => {
    const { labels, control } = await render({ item: grant, available: [] });
    expect(labels()).toContain(BILLS);
    expect(labels()).not.toContain(PAYMENTS_READ);
    expect((control(BILLS) as HTMLInputElement).checked).toBe(true);
  });
});

describe('IntegratorGrantForm: errors of the server', () => {
  async function fail(
    code: 'VALIDATION_ERROR' | 'CONFLICT' | 'FORBIDDEN',
    details: { field: string; issue: string }[],
    onBehalf = false,
  ) {
    const rendered = await render({ onBehalf });
    await rendered.set({ error: apiError(code, details) });
    await rendered.view();
    return rendered;
  }

  it('shows an integrator that is already granted on its field', async () => {
    const { error } = await fail('VALIDATION_ERROR', [{ field: 'integratorId', issue: 'taken' }]);
    expect(error(INTEGRATOR)).toBe('INTEGRATOR_GRANTS.ERROR.TAKEN');
  });

  it('shows an integrator that is not available on its field', async () => {
    const { error } = await fail('VALIDATION_ERROR', [{ field: 'integratorId', issue: 'incorrect' }]);
    expect(error(INTEGRATOR)).toBe('INTEGRATOR_GRANTS.ERROR.NOT_AVAILABLE');
  });

  it('shows a permission beyond the maximum of the integrator under the permissions', async () => {
    const { root } = await fail('VALIDATION_ERROR', [{ field: 'permissions.1', issue: 'notAllowed' }]);
    expect(root.querySelector('.error[id^=fc-grant-permissions-error]')!.textContent).toContain(
      'INTEGRATOR_GRANTS.ERROR.NOT_ALLOWED',
    );
  });

  it('shows a place that does not belong to the group under the places', async () => {
    const { root, tick, set, view } = await render();
    await tick(ALL_PLACES, false);
    await set({ error: apiError('VALIDATION_ERROR', [{ field: 'placeIds.0', issue: 'incorrect' }]) });
    await view();
    expect(root.textContent).toContain('INTEGRATOR_GRANTS.ERROR.PLACE_INCORRECT');
  });

  it('shows a 403 under the password when acting on behalf, as the form message otherwise', async () => {
    const behalf = await fail('FORBIDDEN', [], true);
    expect(behalf.error(PASSWORD)).toBe('INTEGRATORS.ERROR.FORBIDDEN');
    expect(behalf.formError()).toBeNull();
  });

  it('forgets the password after a wrong one', async () => {
    const { type, set, view, control } = await render({ onBehalf: true });
    await type(PASSWORD, 'Secret-1234');
    await set({ error: apiError('FORBIDDEN', []) });
    await view();
    expect((control(PASSWORD) as HTMLInputElement).value).toBe('');
  });

  it('shows what it cannot match to a field as the message of the form', async () => {
    const { formError } = await fail('VALIDATION_ERROR', [{ field: 'other', issue: 'required' }]);
    expect(formError()).toBeTruthy();
  });

  it('shows a conflict without details as the message of the form', async () => {
    const { formError } = await fail('CONFLICT', []);
    expect(formError()).toBe('INTEGRATORS.ERROR.CONFLICT');
  });
});
