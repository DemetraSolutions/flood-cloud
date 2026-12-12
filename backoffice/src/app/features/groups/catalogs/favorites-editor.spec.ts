import { TestBed } from '@angular/core/testing';
import { GroupFeatures } from '../../../core/groups/group-features';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CatalogsApi, FlaggedProduct } from './catalogs-api';
import { apiError, cleanUpEditor, renderApiEditor } from '../../../../testing/catalog-editor';
import { aFavoritesList } from '../../../../testing/fidelity';
import { MAX_FAVORITE_PRODUCTS } from './catalog.types';
import { FavoritesBody, FavoritesEditor, orderedProductIds } from './favorites-editor';

const NAME = 'CATALOG.PRODUCT_FAVORITES.FIELD.NAME';
const PRODUCTS = 'CATALOG.PRODUCT_FAVORITES.FIELD.PRODUCTS';

const render = (inputs: Record<string, unknown> = {}, names: Record<string, string> = {}) =>
  renderApiEditor<FavoritesBody, FavoritesEditor>(
    FavoritesEditor,
    { groupId: 'g1', ...inputs },
    { names },
  );

afterEach(cleanUpEditor);

describe('orderedProductIds', () => {
  it('orders by position, keeping the stored order for equal ones and putting those without last', () => {
    expect(
      orderedProductIds([
        { productId: 'x', position: null },
        { productId: 'b', position: 2 },
        { productId: 'a', position: 1 },
        { productId: 'c', position: 2 },
        { productId: 'y', position: null },
      ]),
    ).toEqual(['a', 'b', 'c', 'x', 'y']);
  });
});

describe('FavoritesEditor: creation', () => {
  it('sends the name and the products in the order chosen, with their place as position', async () => {
    const { type, pick, submit, saved, root, view } = await render();
    await type(NAME, ' Bar ');
    await pick('Cornetto');
    await pick('Caffè');
    await submit();
    expect(saved).toEqual([
      {
        name: 'Bar',
        products: [
          { productId: 'prod2', position: 0 },
          { productId: 'prod1', position: 1 },
        ],
      },
    ]);
    expect(root.querySelector('legend')?.textContent).toContain(PRODUCTS);
    await view();
  });

  it('reads the products from the lookup of the group', async () => {
    const { reads } = await render();
    expect(reads.lookup).toHaveBeenCalledWith('g1', 'products', { q: '', cursor: null });
  });

  it('requires a name', async () => {
    const { submit, saved, error } = await render();
    await submit();
    expect(saved).toEqual([]);
    expect(error(NAME)).toBe('FORM.ISSUE.REQUIRED');
  });

  it('refuses more than 500 products', async () => {
    const item = aFavoritesList({
      products: Array.from({ length: MAX_FAVORITE_PRODUCTS + 1 }, (_, n) => ({
        productId: `p${n}`,
        position: n,
      })),
    });
    const { type, submit, saved, root } = await render({ item });
    await type(NAME, 'Other');
    await submit();
    expect(saved).toEqual([]);
    expect(root.textContent).toContain('FORM.ISSUE.TOO_MANY');
  });

  it('closes on cancel', async () => {
    const { cancel, cancelled } = await render();
    cancel().click();
    expect(cancelled()).toBe(1);
  });
});

describe('FavoritesEditor: modification', () => {
  const names = { prod1: 'Caffè', prod2: 'Cornetto' };

  it('lists the products by position with their names, and cannot be saved unchanged', async () => {
    const { chosen, save, reads } = await render({ item: aFavoritesList() }, names);
    expect(reads.lookupNames).toHaveBeenCalledWith('g1', 'products', ['prod2', 'prod1']);
    expect(chosen(PRODUCTS)).toEqual(['Caffè', 'Cornetto']);
    expect(save().disabled).toBe(true);
  });

  it('sends only the name when the products are unchanged', async () => {
    const { type, submit, saved } = await render({ item: aFavoritesList() }, names);
    await type(NAME, 'Cafeteria');
    await submit();
    expect(saved).toEqual([{ name: 'Cafeteria' }]);
  });

  it('sends the whole list of products, in order, when it changes', async () => {
    const { root, view, submit, saved } = await render({ item: aFavoritesList() }, names);
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button[data-move="prod1"]')];
    buttons[1].click();
    await view();
    await submit();
    expect(saved).toEqual([
      {
        products: [
          { productId: 'prod2', position: 0 },
          { productId: 'prod1', position: 1 },
        ],
      },
    ]);
  });
});

describe('FavoritesEditor: server errors', () => {
  it('shows the rejection of a product on the products field', async () => {
    const { root, formError } = await render({
      error: apiError('VALIDATION_ERROR', [{ field: 'products.1.productId', issue: 'incorrect' }]),
    });
    expect(root.textContent).toContain('FORM.ISSUE.INCORRECT');
    expect(formError()).toBeNull();
  });

  it('shows what fits no field on the form', async () => {
    const { formError } = await render({
      error: apiError('VALIDATION_ERROR', [{ field: '(body)', issue: 'tooMany' }]),
    });
    expect(formError()).toBe('CATALOG.ERROR.TOO_MANY');
  });

  it('shows the validation errors of the fields left empty once touched', async () => {
    const { blurAll, root } = await render();
    await blurAll();
    expect(root.querySelectorAll('.error span').length).toBeGreaterThan(0);
  });
});

describe('FavoritesEditor: copy', () => {
  it('opens pre-filled, with the suffix on the name and the products in order, and creates', async () => {
    const { control, chosen, submit, saved, reads } = await render(
      { copyOf: aFavoritesList({ name: 'Bar' }) },
      { prod1: 'Caffè', prod2: 'Cornetto' },
    );
    expect((control(NAME) as HTMLInputElement).value).toBe('Bar CATALOG.COPY_SUFFIX');
    expect(reads.lookupNames).toHaveBeenCalledWith('g1', 'products', ['prod2', 'prod1']);
    expect(chosen(PRODUCTS)).toEqual(['Caffè', 'Cornetto']);
    await submit();
    expect(saved).toEqual([
      {
        name: 'Bar CATALOG.COPY_SUFFIX',
        products: [
          { productId: 'prod1', position: 0 },
          { productId: 'prod2', position: 1 },
        ],
      },
    ]);
  });

  it('ignores the copy when a list is being changed', async () => {
    const { control } = await render({
      item: aFavoritesList({ name: 'Other' }),
      copyOf: aFavoritesList({ name: 'Bar' }),
    });
    expect((control(NAME) as HTMLInputElement).value).toBe('Other');
  });
});

describe('FavoritesEditor: import of the flagged products', () => {
  const FAVORITE = 'CATALOG.PRODUCT_FAVORITES.IMPORT.FAVORITE';
  const HANDHELD = 'CATALOG.PRODUCT_FAVORITES.IMPORT.HANDHELD';
  const product = (id: string, name: string | null = id, code: string | null = null) =>
    ({ id, name, code }) satisfies FlaggedProduct;
  const page = (data: FlaggedProduct[], next: string | null = null) => ({
    data,
    page: { limit: 100, next },
  });

  async function renderImport(
    inputs: Record<string, unknown> = {},
    pages: ReturnType<typeof page>[] = [],
    handheld = false,
  ) {
    vi.spyOn(GroupFeatures.prototype, 'enabledFor').mockReturnValue(handheld);
    const ensure = vi.spyOn(GroupFeatures.prototype, 'ensure').mockResolvedValue(undefined);
    const flagged = vi.spyOn(CatalogsApi.prototype, 'flaggedProducts');
    for (const answer of pages) {
      flagged.mockResolvedValueOnce(answer);
    }
    const rendered = await render(inputs, { prod1: 'Caffè', prod2: 'Cornetto' });
    const press = async (label: string) => {
      [...rendered.root.querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === label)!
        .click();
      await rendered.view();
    };
    const buttons = () => [
      ...rendered.root.querySelectorAll<HTMLButtonElement>('.import-actions button'),
    ];
    const summary = () => rendered.root.querySelector('p[role=status], p[role=alert]');
    return { ...rendered, press, buttons, summary, flagged, ensure };
  }
  const said = () => vi.mocked(TestBed.inject(I18nService).t);

  it('offers only the till import when the group has no rooms, and loads the features of the group', async () => {
    const { buttons, ensure, summary } = await renderImport();
    expect(buttons().map((b) => b.textContent?.trim())).toEqual([FAVORITE]);
    expect(ensure).toHaveBeenCalledWith('g1');
    expect(summary()).toBeNull();
  });

  it('adds the products of every page after the ones in the list, with their names, and saves nothing', async () => {
    const { press, chosen, flagged, summary, saved, submit, type } = await renderImport({}, [
      page([product('x1', 'Tea'), product('x2', null, 'C2')], 'next'),
      page([product('x3', null, null)]),
    ]);
    await press(FAVORITE);
    expect(flagged).toHaveBeenNthCalledWith(1, 'g1', 'favorite', null);
    expect(flagged).toHaveBeenNthCalledWith(2, 'g1', 'favorite', 'next');
    expect(chosen(PRODUCTS)).toEqual(['Tea', 'C2', 'CATALOG.NO_NAME']);
    expect(summary()?.getAttribute('role')).toBe('status');
    expect(summary()?.textContent).toBe('CATALOG.PRODUCT_FAVORITES.IMPORT.DONE');
    expect(said()).toHaveBeenCalledWith('CATALOG.PRODUCT_FAVORITES.IMPORT.DONE', {
      added: 3,
      present: 0,
      over: 0,
      max: MAX_FAVORITE_PRODUCTS,
    });
    expect(saved).toEqual([]);
    await type(NAME, 'Imported');
    await submit();
    expect(saved[0].products!.map((p) => p.productId)).toEqual(['x1', 'x2', 'x3']);
  });

  it('does not add twice the products already in the list, and keeps their place and name', async () => {
    const { press, chosen, summary } = await renderImport({ item: aFavoritesList() }, [
      page([product('prod1', 'Other name'), product('x1', 'Tea'), product('x1', 'Tea')]),
    ]);
    await press(FAVORITE);
    expect(chosen(PRODUCTS)).toEqual(['Caffè', 'Cornetto', 'Tea']);
    expect(said()).toHaveBeenCalledWith('CATALOG.PRODUCT_FAVORITES.IMPORT.DONE', {
      added: 1,
      present: 2,
      over: 0,
      max: MAX_FAVORITE_PRODUCTS,
    });
    expect(summary()?.getAttribute('role')).toBe('status');
  });

  it('counts the products that do not fit and stops reading when the list is full', async () => {
    const item = aFavoritesList({
      products: Array.from({ length: MAX_FAVORITE_PRODUCTS - 1 }, (_, n) => ({
        productId: `p${n}`,
        position: n,
      })),
    });
    const { press, flagged, summary, buttons } = await renderImport({ item }, [
      page([product('x1'), product('x2'), product('x3')], 'more'),
    ]);
    await press(FAVORITE);
    expect(flagged).toHaveBeenCalledTimes(1);
    expect(said()).toHaveBeenCalledWith('CATALOG.PRODUCT_FAVORITES.IMPORT.DONE_MORE', {
      added: 1,
      present: 0,
      over: 2,
      max: MAX_FAVORITE_PRODUCTS,
    });
    expect(summary()?.textContent).toBe('CATALOG.PRODUCT_FAVORITES.IMPORT.DONE_MORE');
    expect(buttons().every((b) => b.disabled)).toBe(true);
  });

  it('turns the import buttons off when the list is full', async () => {
    const item = aFavoritesList({
      products: Array.from({ length: MAX_FAVORITE_PRODUCTS }, (_, n) => ({
        productId: `p${n}`,
        position: n,
      })),
    });
    const { root, flagged } = await renderImport({ item }, [page([product('x1')])]);
    // The list is full: the buttons are off, so the import is called directly.
    expect(root.querySelectorAll<HTMLButtonElement>('.import-actions button')[0].disabled).toBe(
      true,
    );
    expect(flagged).not.toHaveBeenCalled();
  });

  it('counts the products over the room on the last page without the "more" message', async () => {
    const item = aFavoritesList({
      products: Array.from({ length: MAX_FAVORITE_PRODUCTS - 1 }, (_, n) => ({
        productId: `p${n}`,
        position: n,
      })),
    });
    const { press } = await renderImport({ item }, [page([product('x1'), product('x2')])]);
    await press(FAVORITE);
    expect(said()).toHaveBeenCalledWith('CATALOG.PRODUCT_FAVORITES.IMPORT.DONE', {
      added: 1,
      present: 0,
      over: 1,
      max: MAX_FAVORITE_PRODUCTS,
    });
  });

  it('offers the handheld import when the group has rooms, and reads that flag', async () => {
    const { press, buttons, flagged } = await renderImport(
      {},
      [page([product('h1', 'Hand')])],
      true,
    );
    expect(buttons().map((b) => b.textContent?.trim())).toEqual([FAVORITE, HANDHELD]);
    await press(HANDHELD);
    expect(flagged).toHaveBeenCalledWith('g1', 'favoriteHandheld', null);
  });

  it('shows the reason as an alert when the read fails, and keeps the list', async () => {
    const { press, summary, flagged, chosen, buttons } = await renderImport({
      item: aFavoritesList(),
    });
    flagged.mockRejectedValueOnce(apiError('FORBIDDEN'));
    await press(FAVORITE);
    expect(summary()?.getAttribute('role')).toBe('alert');
    expect(summary()?.textContent).toBe('CATALOG.ERROR.FORBIDDEN');
    expect(chosen(PRODUCTS)).toEqual(['Caffè', 'Cornetto']);
    expect(buttons().every((b) => !b.disabled)).toBe(true);
  });

  it('clears the previous outcome when it starts again', async () => {
    const { press, summary, flagged } = await renderImport();
    flagged.mockRejectedValueOnce(new Error('boom'));
    await press(FAVORITE);
    expect(summary()?.getAttribute('role')).toBe('alert');
    flagged.mockResolvedValueOnce(page([]));
    await press(FAVORITE);
    expect(summary()?.getAttribute('role')).toBe('status');
  });
});
