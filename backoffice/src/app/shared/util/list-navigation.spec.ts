import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { createListNavigation, sortParam, tableSortOf, validSort } from './list-navigation';

@Component({ selector: 'fc-host', template: '' })
class Host {
  readonly cursor = signal<string | undefined>(undefined);
  readonly group = signal('g1');
  readonly plain = createListNavigation(() => this.cursor());
  readonly scoped = createListNavigation(
    () => this.cursor(),
    () => this.group(),
  );
}

async function render(url = '/list?q=bar') {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: 'list', component: Host }])],
  });
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(url, Host);
  return { host, router: TestBed.inject(Router) };
}

describe('createListNavigation', () => {
  it('writes query parameters to the URL of the page, merged with the ones it has', async () => {
    const { host, router } = await render();
    expect(await host.plain.navigate({ limit: '50' })).toBe(true);
    expect(router.url).toBe('/list?q=bar&limit=50');
    await host.plain.navigate({ q: null, limit: undefined, sort: '-name' });
    expect(router.url).toBe('/list?sort=-name');
  });

  it('goes to the next pages and back, remembering the cursors of the pages before', async () => {
    const { host, router } = await render();
    const shows = (url: string) => vi.waitFor(() => expect(router.url).toBe(url));
    expect(host.plain.hasPrevious()).toBe(false);

    host.plain.next('c2');
    await shows('/list?q=bar&cursor=c2');
    expect(host.plain.hasPrevious()).toBe(true);
    host.cursor.set('c2');
    host.plain.next('c3');
    await shows('/list?q=bar&cursor=c3');

    host.plain.previous();
    await shows('/list?q=bar&cursor=c2');
    expect(host.plain.hasPrevious()).toBe(true);
    host.plain.previous();
    // The first page has no cursor.
    await shows('/list?q=bar');
    expect(host.plain.hasPrevious()).toBe(false);
  });

  it('shows the first page again when a filter changes', async () => {
    const { host, router } = await render('/list?q=bar&cursor=c2');
    host.cursor.set('c2');
    host.plain.next('c3');
    expect(host.plain.hasPrevious()).toBe(true);
    expect(await host.plain.change({ q: 'pub' })).toBe(true);
    expect(router.url).toBe('/list?q=pub');
    expect(host.plain.hasPrevious()).toBe(false);
  });

  it('forgets the pages before when what the list depends on changes', async () => {
    const { host } = await render();
    host.scoped.next('c2');
    host.plain.next('c2');
    expect(host.scoped.hasPrevious()).toBe(true);
    host.group.set('g2');
    expect(host.scoped.hasPrevious()).toBe(false);
    expect(host.plain.hasPrevious()).toBe(true);
  });
});

describe('tableSortOf and sortParam', () => {
  it.each([
    ['name', { key: 'name', direction: 'asc' }],
    ['-createdAt', { key: 'createdAt', direction: 'desc' }],
  ] as const)('reads %s and writes it back', (value, sort) => {
    expect(tableSortOf(value)).toEqual(sort);
    expect(sortParam(sort)).toBe(value);
  });
});

describe('validSort', () => {
  const keys = ['date', 'number'];

  it('keeps a key of the list, also descending', () => {
    expect(validSort('number', keys, '-date')).toBe('number');
    expect(validSort('-number', keys, '-date')).toBe('-number');
  });

  it('falls back on the default for a missing, empty or unknown value', () => {
    expect(validSort(undefined, keys, '-date')).toBe('-date');
    expect(validSort('', keys, '-date')).toBe('-date');
    expect(validSort('total', keys, '-date')).toBe('-date');
    expect(validSort('--number', keys, '-date')).toBe('-date');
  });
});
