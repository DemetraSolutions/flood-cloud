import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentProviders, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ManualBlock,
  ManualChapter,
  ManualChapterMeta,
  ManualIndex,
  ManualInline,
} from '../app/features/manual/manual.types';
import { searchWorld, SearchWorld, WorldOptions } from './search';

const text = (value: string): ManualInline => ({ type: 'text', text: value });
const paragraph = (...inlines: ManualInline[]): ManualBlock => ({ type: 'paragraph', inlines });
const heading = (
  level: 2 | 3 | 4,
  id: string,
  title: string,
  entries: readonly string[] = [],
): ManualBlock => ({ type: 'heading', level, id, inlines: [text(title)], entries });

/** The chapters of the test manual, as `index.json` lists them. */
export const MANUAL_CHAPTERS: readonly ManualChapterMeta[] = [
  {
    id: 'intro',
    title: 'Introduzione',
    order: 0,
    entries: [],
    sections: [
      { id: 'general', title: 'Per tutti', level: 2, entries: [] },
      { id: 'general-detail', title: 'Un dettaglio', level: 3, entries: [] },
      { id: 'deep', title: 'Molto in basso', level: 4, entries: [] },
      { id: 'admin', title: 'Solo per i dealer', level: 2, entries: ['dealers'] },
      { id: 'admin-detail', title: 'Dettaglio dei dealer', level: 3, entries: [] },
      { id: 'after', title: 'Dopo i dealer', level: 2, entries: [] },
    ],
  },
  {
    id: 'catalog',
    title: 'Catalogo',
    order: 1,
    entries: ['products-list'],
    sections: [{ id: 'list', title: 'Elenco', level: 2, entries: [] }],
  },
  {
    id: 'catalog-new',
    title: 'Nuovo prodotto',
    order: 2,
    parent: 'catalog',
    entries: ['products-new'],
    sections: [],
  },
  {
    id: 'dealers',
    title: 'Dealer',
    order: 3,
    entries: ['dealers'],
    sections: [],
  },
];

/** The index of the test manual. */
export const MANUAL_INDEX: ManualIndex = { chapters: MANUAL_CHAPTERS };

/** The chapter files of the test manual, by id. */
export const MANUAL_FILES: Readonly<Record<string, ManualChapter>> = {
  intro: {
    id: 'intro',
    title: 'Introduzione',
    entries: [],
    blocks: [
      paragraph(text('Apertura del manuale.')),
      heading(2, 'general', 'Per tutti'),
      paragraph(text('Testo per tutti.')),
      heading(3, 'general-detail', 'Un dettaglio'),
      paragraph(text('Dettaglio.')),
      heading(4, 'deep', 'Molto in basso'),
      paragraph(text('Molto in basso.')),
      heading(2, 'admin', 'Solo per i dealer', ['dealers']),
      paragraph(text('Testo SEGRETO ai dealer.')),
      heading(3, 'admin-detail', 'Dettaglio dei dealer'),
      paragraph(text('Dettaglio SEGRETO.')),
      heading(2, 'after', 'Dopo i dealer'),
      paragraph(
        text('Vedi '),
        {
          type: 'link',
          target: { kind: 'chapter', chapter: 'catalog-new' },
          children: [text('come si crea un prodotto')],
        },
        text(', '),
        {
          type: 'link',
          target: { kind: 'chapter', chapter: 'intro', section: 'admin' },
          children: [text('la parte per i dealer')],
        },
        text(', '),
        {
          type: 'link',
          target: { kind: 'chapter', chapter: 'intro', section: 'general' },
          children: [text('la parte per tutti')],
        },
        text(' e '),
        {
          type: 'link',
          target: { kind: 'entry', entry: 'products-list' },
          children: [text('l’elenco dei prodotti')],
        },
        text(' o '),
        {
          type: 'link',
          target: { kind: 'entry', entry: 'products-new' },
          children: [text('il nuovo prodotto')],
        },
        text('.'),
      ),
    ],
  },
  catalog: {
    id: 'catalog',
    title: 'Catalogo',
    entries: ['products-list'],
    blocks: [
      paragraph(text('Il catalogo.')),
      heading(2, 'list', 'Elenco'),
      paragraph(text('Elenco.')),
    ],
  },
  'catalog-new': {
    id: 'catalog-new',
    title: 'Nuovo prodotto',
    entries: ['products-new'],
    blocks: [paragraph(text('Crea un prodotto.'))],
  },
  dealers: {
    id: 'dealers',
    title: 'Dealer',
    entries: ['dealers'],
    blocks: [paragraph(text('I dealer.'))],
  },
};

/** A search world (who the user is) with the HTTP testing backend, for the manual specs. */
export function manualWorld(
  options: WorldOptions = {},
  extraProviders: readonly (Provider | EnvironmentProviders)[] = [],
): {
  readonly world: SearchWorld;
  readonly http: HttpTestingController;
} {
  const world = searchWorld(options, [
    provideHttpClient(),
    provideHttpClientTesting(),
    ...extraProviders,
  ]);
  return { world, http: TestBed.inject(HttpTestingController) };
}
