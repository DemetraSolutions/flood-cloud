import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeImage, GROUP } from '../../../testing/companies';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { Role } from '../../core/session/session.types';
import { UPLOAD_MAX_BYTES } from '../companies/media-upload';
import { MediaUploadDialog } from './media-upload-dialog';

const LIST = `${API}/v1/groups/${GROUP}/media/images`;
const C1 = '665f1c2e9b1d4a0012ab34b1';
const C2 = '665f1c2e9b1d4a0012ab34b2';

async function render(role: Role, companies: { id: string; name: string }[] = []) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      {
        provide: ReferenceStore,
        useValue: { page: async () => ({ data: companies, page: { limit: 100, next: null } }) },
      },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role, permissions: ['companies:read', 'products:update'] });
  const fixture = TestBed.createComponent(MediaUploadDialog);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('open', true);
  const uploaded = vi.fn();
  fixture.componentInstance.uploaded.subscribe(uploaded);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  await view();
  const choose = async (file: File | null) => {
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: { item: () => file, length: file === null ? 0 : 1 },
    });
    input.dispatchEvent(new Event('change'));
    await view();
  };
  const send = () => root.querySelector<HTMLButtonElement>('footer button:last-of-type')!;
  const select = () => root.querySelector<HTMLSelectElement>('select');
  return { fixture, root, view, choose, send, select, uploaded };
}

function imageFile(type = 'image/png', size = 100): File {
  const file = new File(['x'], 'logo.png', { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  sessionStorage.clear();
});

describe('MediaUploadDialog', () => {
  it('lets an administrator of the group leave the image to the whole group', async () => {
    const { choose, send, select, uploaded, fixture, view } = await render('SA', [
      { id: C1, name: 'Uno' },
    ]);
    expect(select()?.options[0].textContent?.trim()).toBe('COMPANIES.MEDIA.SHARED');
    expect(send().disabled).toBe(true);
    await choose(imageFile());
    expect(send().disabled).toBe(false);
    send().click();
    await view();
    const req = backend().expectOne((r) => r.method === 'POST' && r.urlWithParams === LIST);
    req.flush({ data: fakeImage() }, { status: 201, statusText: 'Created' });
    await view();
    expect(uploaded).toHaveBeenCalledWith(fakeImage());
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('uploads for the company chosen', async () => {
    const { choose, send, select, view } = await render('PSA', [
      { id: C1, name: 'Uno' },
      { id: C2, name: 'Due' },
    ]);
    select()!.value = C2;
    select()!.dispatchEvent(new Event('change'));
    await choose(imageFile());
    send().click();
    await view();
    backend().expectOne(`${LIST}?companyId=${C2}`).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    expect(send().disabled).toBe(false);
  });

  it('asks nothing of an administrator without companies to choose from', async () => {
    const { select } = await render('D');
    expect(select()).toBeNull();
  });

  it('chooses the only company of a company administrator, who must give one', async () => {
    const { choose, send, select, view } = await render('CA', [{ id: C1, name: 'Uno' }]);
    expect(select()?.value).toBe(C1);
    await choose(imageFile());
    send().click();
    await view();
    backend().expectOne(`${LIST}?companyId=${C1}`).flush({ data: fakeImage() }, { status: 201, statusText: 'Created' });
    await view();
  });

  it('keeps the upload off until a store administrator with several companies chooses one', async () => {
    const { choose, send, select, view } = await render('PA', [
      { id: C1, name: 'Uno' },
      { id: C2, name: 'Due' },
    ]);
    await choose(imageFile());
    expect(send().disabled).toBe(true);
    select()!.value = C1;
    select()!.dispatchEvent(new Event('change'));
    await view();
    expect(send().disabled).toBe(false);
  });

  it('checks the type and the size, and forgets a file that is taken back', async () => {
    const { choose, send, root } = await render('SA');
    await choose(imageFile('image/svg+xml'));
    expect(root.querySelector('.problem')?.textContent).toBe('COMPANIES.MEDIA.FILE_TYPE');
    await choose(imageFile('image/png', UPLOAD_MAX_BYTES + 1));
    expect(root.querySelector('.problem')?.textContent).toBe('COMPANIES.MEDIA.FILE_SIZE');
    expect(send().disabled).toBe(true);
    await choose(imageFile());
    await choose(null);
    expect(send().disabled).toBe(true);
    expect(root.querySelector('.problem')?.textContent).toBe('');
  });

  it('shows why the server refused the file', async () => {
    const { choose, send, root, view } = await render('SA');
    await choose(imageFile());
    send().click();
    await view();
    backend()
      .expectOne((r) => r.method === 'POST')
      .flush(errorBody('PAYLOAD_TOO_LARGE'), { status: 413, statusText: 'x' });
    await view();
    expect(root.querySelector('.problem')?.textContent).toBe('COMPANIES.MEDIA.UPLOAD_ERROR.TOO_LARGE');
  });

  it('does not submit the form of the dialog', async () => {
    const { root } = await render('SA');
    const submit = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
  });

  it('closes when the dialog is dismissed', async () => {
    const { root, fixture } = await render('SA');
    root.querySelector<HTMLDialogElement>('dialog')!.close();
    await settle();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('closes with Annulla', async () => {
    const { root, fixture } = await render('SA');
    root.querySelector<HTMLButtonElement>('footer button')!.click();
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
