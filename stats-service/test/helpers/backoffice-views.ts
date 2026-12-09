import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The folder of the backoffice statistics features, as the monorepo has it next to this service. */
export const BACKOFFICE_STATS = resolvePath(dirname(fileURLToPath(import.meta.url)), '../../../backoffice/src/app/features/stats');

/** Whether the backoffice sources are there (the service can be built from its own folder alone). */
export const HAS_BACKOFFICE = existsSync(BACKOFFICE_STATS);

const ROOT = pathToFileURL(`${resolvePath(BACKOFFICE_STATS, '../../..')}/`).href;
const INSTALL = Symbol.for('flood.backoffice-views.hooks');

/**
 * Rewrites the named imports of a backoffice file into namespace imports with a destructuring, so that an import of a TYPE (erased by the Angular build, but
 * not by Node's type stripping) or of a module that is not loaded gives `undefined` instead of a link error.
 */
function tolerantImports(source: string): string {
  let n = 0;
  return source.replace(/import\s*\{([^}]*)\}\s*from\s*'([^']+)';/g, (_all, names: string, from: string) => {
    n += 1;
    const pairs = names
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '')
      .map((name) => name.replace(/^type\s+/, '').replace(/^(\w+)\s+as\s+(\w+)$/, '$1: $2'));
    return `import * as __m${String(n)} from '${from}'; const { ${pairs.join(', ')} } = __m${String(n)};`;
  });
}

/** Installs, once per process, the module hooks that let Node load the (extensionless, Angular-flavoured) TypeScript files of the backoffice views. */
function install(): void {
  const flags = globalThis as unknown as Record<symbol, boolean>;
  if (flags[INSTALL] === true) {
    return;
  }
  flags[INSTALL] = true;
  registerHooks({
    resolve(specifier, context, next) {
      const parent = context.parentURL;
      if (parent?.startsWith(ROOT) !== true) {
        return next(specifier, context);
      }
      // Angular and the other packages are not needed by the views (they only read data): an empty module stands in for them
      if (!specifier.startsWith('.')) {
        return { url: 'data:text/javascript,export{}', shortCircuit: true, format: 'module' };
      }
      const target = fileURLToPath(new URL(specifier, parent));
      // the helpers, the services and the components pull in Angular and the browser: a view only reads data, and what it takes from them is a type or a constant it only uses in functions
      if (!/-views$/.test(target)) {
        return { url: 'data:text/javascript,export{}', shortCircuit: true, format: 'module' };
      }
      return { url: pathToFileURL(`${target}.ts`).href, shortCircuit: true, format: 'module' };
    },
    load(url, context, next) {
      if (!url.startsWith(ROOT) || !url.endsWith('.ts')) {
        return next(url, context);
      }
      // a page keeps its view next to its component: the decorated class is cut off, the data above it is all that is read
      const text = readFileSync(fileURLToPath(url), 'utf8');
      const cut = text.search(/^@(Component|Injectable)\(/m);
      const source = stripTypeScriptTypes(tolerantImports(cut === -1 ? text : text.slice(0, cut)), { mode: 'strip' });
      return { format: 'module', source, shortCircuit: true };
    },
  });
}

/** A request body fragment a page sends beside its queries. */
export type PageBody = Readonly<Record<string, unknown>>;

/** One group of queries a page sends in one request, with the bodies it sends them with. */
export interface PageRequest {
  /** Where it comes from (page and tab). */
  readonly source: string;
  readonly queries: readonly unknown[];
  /** The filter bodies the page may send with them: period or days, times, filters. */
  readonly bodies: readonly PageBody[];
}

/** The view of the server a page tab asks for (`ServerViewSpec` of the backoffice). */
interface ServerSpec {
  readonly view: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly grain?: true;
  readonly tables?: true;
}

/** A tab (`StatsViewSpec` of the backoffice): its queries and, when the server derives it, the view. */
interface TabSpec {
  readonly queries: readonly unknown[];
  readonly comparison?: string;
  readonly server?: ServerSpec;
}

type Views = Readonly<Record<string, TabSpec>>;

/** A tab the server derives from a named view: the page sends the view, its parameters and its perimeter, never queries. */
export interface PageViewRequest {
  /** Where it comes from (page and tab). */
  readonly source: string;
  /** The bodies the page may send: the view, its parameters and the perimeter. */
  readonly bodies: readonly PageBody[];
}

const ID = '0123456789abcdef01234567';
const PERIODS: readonly PageBody[] = [{ period: 'thisMonth' }, { from: '2026-05-01', to: '2026-05-31', fromTime: '06:00', toTime: '22:00' }, { from: '2026-05-01', to: '2026-05-31', places: [ID] }];

/**
 * The bodies a page sends to the view it reads from the server, as the backoffice builds them (`viewRequestOf`): the view, its parameters (with each granularity when it takes one),
 * `tables` when it carries the answers of the queries, the perimeter and never the filters (the server fixes them). A view by reference asks only with the comparison on; the others
 * ask also with it, unless the tab never compares.
 */
function serverBodies(server: ServerSpec, comparison: string | undefined): readonly PageBody[] {
  const references = server.view === 'growth' ? ['previous'] : comparison === 'never' ? [undefined] : [undefined, 'previous'];
  return PERIODS.flatMap((period) =>
    (server.grain === true ? ['day', 'week', 'month'] : [undefined]).flatMap((grain) => {
      const params = { ...server.params, ...(grain === undefined ? {} : { grain }) };
      return references.map((reference) => ({
        view: server.view,
        ...(Object.keys(params).length === 0 ? {} : { params }),
        ...period,
        ...(reference === undefined ? {} : { reference }),
        ...(server.tables === true ? { tables: true } : {}),
      }));
    }),
  );
}

const withFilters = (filters: Readonly<Record<string, unknown>> | undefined): readonly PageBody[] => PERIODS.map((body) => (filters === undefined ? body : { ...body, filters }));

/**
 * Loads the statistics views of the backoffice directly from its sources and lists every request the pages can send: one entry per tab, with the bodies (period, days with times,
 * stores, and the filters the page adds) it may be sent with.
 *
 * @returns The requests of queries, ready to be validated by `parseQueryRequest`, and the requests of named views, ready for `parseViewRequest`.
 */
export async function loadPageRequests(): Promise<{ readonly queries: PageRequest[]; readonly views: PageViewRequest[] }> {
  install();
  const load = async (path: string): Promise<Record<string, unknown>> => (await import(pathToFileURL(`${BACKOFFICE_STATS}/${path}.ts`).href)) as Record<string, unknown>;
  const requests: PageRequest[] = [];
  const named: PageViewRequest[] = [];
  const page = (source: string, view: TabSpec, bodies: readonly PageBody[]): void => {
    // the queries of a tab are the ones the page sends (a tab the server derives with no tables has none, and sends the view alone)
    if (view.queries.length > 0) {
      requests.push({ source, queries: view.queries, bodies });
    }
    if (view.server !== undefined) {
      named.push({ source, bodies: serverBodies(view.server, view.comparison) });
    }
  };
  const tabs = (source: string, views: Views, bodiesOf: (tab: string) => readonly PageBody[]): void => {
    for (const [tab, view] of Object.entries(views)) {
      page(`${source}.${tab}`, view, bodiesOf(tab));
    }
  };
  const plain = (): readonly PageBody[] => withFilters(undefined);

  tabs('sales', (await load('sales/sales-views'))['SALES_VIEWS'] as Views, plain);
  tabs('payments', (await load('payments/payments-views'))['PAYMENTS_VIEWS'] as Views, plain);
  tabs('customers', (await load('customers/customers-views'))['CUSTOMERS_VIEWS'] as Views, plain);
  tabs('time-slots', (await load('time-slots/time-slots-views'))['TIME_SLOTS_VIEWS'] as Views, plain);
  // the dashboard sends the period of its tab, alone
  const dashboard = await load('dashboard/dashboard-views');
  tabs('dashboard', dashboard['DASHBOARD_VIEWS'] as Views, (tab) => [{ period: tab }]);
  const tgm = await load('tgm/tgm-views');
  const tgmFilters = tgm['TGM_FILTERS'] as Record<string, unknown>;
  tabs('tgm', tgm['TGM_VIEWS'] as Views, (tab) => [...withFilters(tgmFilters), ...(tab === 'products' ? withFilters({ ...tgmFilters, categories: [ID] }) : [])]);
  const categories = await load('categories/categories-views');
  tabs('categories', categories['CATEGORIES_VIEWS'] as Views, (tab) => (tab === 'departments' ? withFilters(categories['DEPARTMENTS_FILTERS'] as Record<string, unknown>) : tab === 'products' ? [...plain(), ...withFilters({ categories: [ID] })] : plain()));
  // the ABC analysis has one view per measure it classes by (the tab of CATEGORIES_VIEWS is the default one)
  tabs('categories.abc', categories['ABC_VIEWS'] as Views, plain);
  const operators = await load('operators/operators-views');
  const sent = operators['SENT_TABS'] as ReadonlySet<string>;
  tabs('operators', operators['OPERATORS_VIEWS'] as Views, (tab) => [...plain(), ...withFilters(sent.has(tab) ? { sentBy: [ID] } : { operators: [ID] })]);
  requests.push({ source: 'devices', queries: ((await load('devices/devices'))['DEVICES_VIEW'] as Views[string]).queries, bodies: plain() });
  tabs('channels', (await load('channels/channels-views'))['CHANNELS_VIEWS'] as Views, plain);
  // the logs of the rooms over time are a second page beside the attention tab
  page('operators.logs', operators['LOGS_VIEW'] as TabSpec, plain());
  // the comparison sends the same questions for both sides, with the operators of the side as a filter
  requests.push({ source: 'compare', queries: (await load('compare/compare-views'))['COMPARE_QUERIES'] as readonly unknown[], bodies: [...plain(), ...withFilters({ operators: [ID] })] });
  // the comparison reads its waterfalls and its tables in one view of two sides
  named.push({ source: 'compare.waterfalls', bodies: [{ view: 'compareWaterfalls', a: PERIODS[0], b: PERIODS[2], tables: true }, { view: 'compareWaterfalls', a: { ...PERIODS[1], filters: { operators: [ID] } }, b: PERIODS[0], tables: true }] });
  return { queries: requests, views: named };
}
