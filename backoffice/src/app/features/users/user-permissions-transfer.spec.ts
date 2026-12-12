import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { blankPos, toUserFormModel, UserFormModel } from './user-model';
import { UserFormState } from './user-form-state';
import { UserPermissionsTransfer } from './user-permissions-transfer';
import { MAX_PERMISSIONS_FILE_BYTES } from './user-permissions-file';

interface Setup {
  actorRole?: string;
  detailsShown?: boolean;
  matrixEditable?: boolean;
  posGrantsEditable?: boolean;
  posOptionsEditable?: boolean;
  favorites?: { id: string }[] | null;
  priceListsFailed?: boolean;
}

function render(setup: Setup = {}) {
  const model = signal<UserFormModel>({ ...toUserFormModel(null, 'CA'), pos: blankPos() });
  const state = {
    actorRole: signal(setup.actorRole ?? 'SA'),
    detailsShown: signal(setup.detailsShown ?? true),
    matrixEditable: signal(setup.matrixEditable ?? true),
    posGrantsEditable: signal(setup.posGrantsEditable ?? true),
    posOptionsEditable: signal(setup.posOptionsEditable ?? true),
    posApplies: signal(true),
    favorites: signal(setup.favorites === undefined ? [{ id: 'fav1' }] : setup.favorites),
    priceListsFailed: signal(setup.priceListsFailed ?? false),
    priceLists: signal([{ id: 'pl1' }]),
    discountCap: signal<number | null>(null),
    model,
    i18n: {
      t: (key: string, params?: unknown) => (params ? `${key} ${JSON.stringify(params)}` : key),
    },
    canGiveModule: () => true,
    canGiveFlag: () => true,
    canGiveAutomatic: () => true,
    canEnablePos: () => true,
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: UserFormState, useValue: state },
      { provide: I18nService, useValue: state.i18n },
    ],
  });
  const fixture: ComponentFixture<UserPermissionsTransfer> =
    TestBed.createComponent(UserPermissionsTransfer);
  const reports: (readonly string[])[] = [];
  fixture.componentInstance.report.subscribe((lines) => reports.push(lines));
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const input = () => root.querySelector<HTMLInputElement>('input[type=file]');
  const buttons = () => [
    ...root.querySelectorAll<HTMLButtonElement>('button.trigger ~ .panel button, .panel button'),
  ];
  const toast = TestBed.inject(ToastService);
  const choose = async (file: File | { size: number; text: () => Promise<string> }) => {
    const el = input()!;
    Object.defineProperty(el, 'files', { configurable: true, value: [file] });
    el.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, root, state, model, reports, input, buttons, toast, choose };
}

const fileOf = (content: unknown) =>
  new File([typeof content === 'string' ? content : JSON.stringify(content)], 'p.json');
const FILE = { format: 'flood-cloud.user-permissions', version: 1 };

describe('UserPermissionsTransfer', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['PSA', 'D', 'SA'])('is offered to %s', (role) => {
    expect(render({ actorRole: role }).root.querySelector('fc-actions-menu')).not.toBeNull();
  });

  it.each(['CA', 'PA', 'E'])('is not offered to %s', (role) => {
    const { root } = render({ actorRole: role });
    expect(root.querySelector('fc-actions-menu')).toBeNull();
    expect(root.querySelector('input')).toBeNull();
  });

  it('is not offered on a form without permissions', () => {
    expect(render({ detailsShown: false }).root.querySelector('fc-actions-menu')).toBeNull();
  });

  it('offers export and import when something is editable', () => {
    expect(render().buttons()).toHaveLength(2);
  });

  it.each(['matrixEditable', 'posGrantsEditable', 'posOptionsEditable'] as const)(
    'offers the import when only %s is true',
    (name) => {
      const none = { matrixEditable: false, posGrantsEditable: false, posOptionsEditable: false };
      expect(render({ ...none, [name]: true }).buttons()).toHaveLength(2);
    },
  );

  it('offers only the export when nothing is editable', () => {
    const { buttons } = render({
      matrixEditable: false,
      posGrantsEditable: false,
      posOptionsEditable: false,
    });
    expect(buttons()).toHaveLength(1);
  });

  it('downloads the permissions of the form as <role>-permessi.json', async () => {
    let saved: Blob | undefined;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      saved = blob;
      return 'blob:test';
    });
    URL.revokeObjectURL = vi.fn();
    let name = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      name = this.download;
    });
    const { buttons, model } = render();
    model.update((m) => ({ ...m, role: 'PA' }));
    buttons()[0].click();
    expect(name).toBe('PA-permessi.json');
    expect(saved!.type).toBe('application/json');
    expect(JSON.parse(await saved!.text())).toMatchObject({
      format: FILE.format,
      version: 1,
      role: 'PA',
    });
  });

  it('opens the file chooser from the import entry', () => {
    const { buttons, input } = render();
    const click = vi.spyOn(input()!, 'click').mockImplementation(() => undefined);
    buttons()[1].click();
    expect(click).toHaveBeenCalled();
  });

  it('puts the values of the file in the form, reports and shows a toast', async () => {
    const { model, reports, toast, choose } = render();
    await choose(
      fileOf({
        ...FILE,
        role: 'PA',
        permissions: { modules: { groups: { r: true } } },
        pos: { options: { favoritesId: 'nope' } },
        extra: 1,
      }),
    );
    expect(model().permissions.modules.groups.r).toBe(true);
    expect(reports).toHaveLength(1);
    expect(reports[0].some((line) => line.startsWith('USERS.TRANSFER.NOTICE.ROLEDIFFERS'))).toBe(
      true,
    );
    expect(reports[0].some((line) => line.startsWith('USERS.TRANSFER.NOTICE.IGNORED'))).toBe(true);
    expect(reports[0].some((line) => line.startsWith('USERS.TRANSFER.NOTICE.DROPPED'))).toBe(true);
    expect(toast.toasts().at(-1)).toMatchObject({
      kind: 'success',
      message: 'USERS.TRANSFER.IMPORTED {"count":1}',
    });
  });

  it('verifies the references against the lists of the form (not verifiable => dropped)', async () => {
    const { model, choose } = render({ favorites: null, priceListsFailed: true });
    await choose(
      fileOf({ ...FILE, pos: { options: { favoritesId: 'fav1', defaultPriceListId: 'pl1' } } }),
    );
    expect(model().pos.options.favoritesId).toBe('');
    expect(model().pos.options.defaultPriceListId).toBe('');
  });

  it('keeps the references that exist', async () => {
    const { model, choose } = render();
    await choose(
      fileOf({ ...FILE, pos: { options: { favoritesId: 'fav1', defaultPriceListId: 'pl1' } } }),
    );
    expect(model().pos.options.favoritesId).toBe('fav1');
    expect(model().pos.options.defaultPriceListId).toBe('pl1');
  });

  it('refuses a file that is too large without reading it', async () => {
    const { model, reports, toast, choose } = render();
    const text = vi.fn();
    await choose({ size: MAX_PERMISSIONS_FILE_BYTES + 1, text });
    expect(text).not.toHaveBeenCalled();
    expect(reports).toEqual([[]]);
    expect(toast.toasts().at(-1)).toMatchObject({
      kind: 'error',
      message: 'USERS.TRANSFER.FAILURE.TOOLARGE',
    });
    expect(model().permissions).toEqual(toUserFormModel(null, 'CA').permissions);
  });

  it.each<[string, unknown, string]>([
    ['not JSON', '{nope', 'NOTJSON'],
    ['another document', { format: 'x' }, 'NOTPERMISSIONS'],
    ['another version', { format: FILE.format, version: 9 }, 'VERSION'],
  ])('refuses %s', async (_name, content, key) => {
    const { reports, toast, choose } = render();
    await choose(fileOf(content));
    expect(reports).toEqual([[]]);
    expect(toast.toasts().at(-1)).toMatchObject({
      kind: 'error',
      message: `USERS.TRANSFER.FAILURE.${key}`,
    });
  });

  it('clears the chooser so the same file can be chosen again', async () => {
    const { input, choose } = render();
    const el = input()!;
    const set = vi.fn();
    Object.defineProperty(el, 'value', { configurable: true, get: () => '', set });
    await choose(fileOf(FILE));
    expect(set).toHaveBeenCalledWith('');
  });

  it('ignores a change without a file', async () => {
    const { model, reports, toast, input, fixture } = render();
    const before = model();
    const spy = vi.spyOn(toast, 'error');
    Object.defineProperty(input()!, 'files', { configurable: true, value: [] });
    input()!.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(model()).toBe(before);
    expect(reports).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('asks the state whether each value can be given', async () => {
    const { model, choose } = render();
    await choose(
      fileOf({
        ...FILE,
        permissions: { modules: { groups: { r: true } } },
        pos: {
          enabled: true,
          grants: { discount: true, automaticCash: { glory: { deposit: true } } },
        },
      }),
    );
    expect(model().permissions.modules.groups.r).toBe(true);
    expect(model().pos.enabled).toBe(true);
    expect(model().pos.grants.discount).toBe(true);
  });
});
