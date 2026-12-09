import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { echoTranslations } from '../../../testing/document-editor';
import { Select } from '../../shared/ui/select/select';
import { StorageSelect } from './storage-select';
import { SetupPlace } from './warehouse.types';

const BAR: SetupPlace = {
  id: '665f1c2e9b1d4a0012ab34b3',
  name: 'Bar Centrale',
  companyId: 'c1',
  companyName: 'Bar Srl',
  storages: [
    { id: 's1', name: 'Cantina', cash: false },
    { id: 's2', name: 'Cucina', cash: true },
  ],
};
const PUB: SetupPlace = { id: '665f1c2e9b1d4a0012ab34b4', name: 'Pub Nord', companyId: 'c1', companyName: 'Bar Srl', storages: [{ id: 's3', name: 'Magazzino', cash: false }] };

async function render(places: SetupPlace[], inputs: Record<string, string> = {}) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const fixture = TestBed.createComponent(StorageSelect);
  fixture.componentRef.setInput('places', places);
  fixture.componentRef.setInput('placeLabel', 'Punto vendita');
  fixture.componentRef.setInput('storageLabel', 'Deposito');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const selects = () => fixture.debugElement.queryAll(By.directive(Select)).map((s) => s.componentInstance as Select);
  const storageOptions = () => [...root.querySelectorAll('select')[1].options].map((o) => o.textContent?.trim());
  return { fixture, root, view, selects, storageOptions, picker: fixture.componentInstance };
}

describe('StorageSelect', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the two selects, the storage one disabled until a point of sale is chosen', async () => {
    const { root, selects } = await render([BAR, PUB]);
    expect(selects().map((s) => s.label())).toEqual(['Punto vendita', 'Deposito']);
    expect(root.querySelectorAll('select')[1].disabled).toBe(true);
  });

  it('offers the storages of the point of sale chosen', async () => {
    const { selects, view, storageOptions, picker } = await render([BAR, PUB]);
    selects()[0].value.set(BAR.id);
    await view();
    expect(picker.placeId()).toBe(BAR.id);
    expect(storageOptions()).toEqual(['WAREHOUSE.NEW.CHOOSE', 'Cantina', 'Cucina']);
    expect(picker.storageId()).toBe('');
    selects()[1].value.set('s2');
    await view();
    expect(picker.storageId()).toBe('s2');
  });

  it('offers no storage for a point of sale that is not in the list', async () => {
    const { storageOptions } = await render([BAR, PUB], { placeId: 'unknown' });
    expect(storageOptions()).toEqual(['WAREHOUSE.NEW.CHOOSE']);
  });

  it('chooses the point of sale at once when there is only one, and keeps it when already chosen', async () => {
    expect((await render([BAR])).picker.placeId()).toBe(BAR.id);
    TestBed.resetTestingModule();
    expect((await render([BAR], { placeId: BAR.id })).picker.placeId()).toBe(BAR.id);
  });

  it('chooses the storage at once when there is only one', async () => {
    expect((await render([BAR, PUB], { placeId: PUB.id })).picker.storageId()).toBe('s3');
    TestBed.resetTestingModule();
    expect((await render([BAR, PUB], { placeId: PUB.id, storageId: 's3' })).picker.storageId()).toBe('s3');
  });

  it('passes the errors to the selects', async () => {
    const { fixture, selects, view } = await render([BAR, PUB]);
    fixture.componentRef.setInput('placeError', 'Obbligatorio');
    fixture.componentRef.setInput('storageError', 'Manca');
    await view();
    expect(selects().map((s) => s.error())).toEqual(['Obbligatorio', 'Manca']);
  });
});
