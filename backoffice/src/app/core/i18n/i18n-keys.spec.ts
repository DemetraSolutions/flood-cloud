import { readdirSync, readFileSync } from 'node:fs';
import { API_ERROR_CODES, CLIENT_ERROR_CODES } from '../api/api.types';
import { FIELD_ISSUES, issueMessageKey } from '../api/field-issues';
import { SOURCE_KEYS } from '../../features/security-policy/security-policy-page';
import { WAIT_KEYS } from '../../shared/forms/form-errors';
import { FEATURE_NAMES, featureTextKey } from '../groups/feature-catalog';
import { GROUP_SECTIONS } from '../../features/groups/group-settings';
import { PROMOTION_SECTIONS } from '../../features/groups/catalogs/promotion-model';
import { INTEGRATION_PROVIDERS } from '../../features/groups/group.types';
import {
  permissionTextKey,
  PUBLIC_PERMISSIONS,
} from '../../features/groups/public-api/api-key.types';
import {
  AUTOMATIC_CASH,
  AUTOMATIC_CASH_DEVICES,
  POS_BOOLEAN_OPTIONS,
  POS_CHOICE_NAMES,
  POS_CHOICES,
  POS_FLAGS,
  POS_GRANT_GROUPS,
  POS_OPTION_GROUPS,
  posKey,
} from '../users/pos.catalog';
import { SHIFT_DAY_KEYS } from '../users/shift-time';
import { PERMISSION_MODULES } from '../../features/users/user.types';
import { COMPANY_SECTIONS, ECOMMERCE_FLAGS } from '../../features/companies/company.types';
import {
  PLACE_TABS,
  SETTINGS_ENTRIES,
  SETTINGS_MENU_GROUPS,
} from '../../features/places/place-nav';
import { TEMPLATE_MODELS } from '../../features/email-templates/template-models';
import { importProblems } from '../../features/tobaccos/tobaccos.types';
import { ALL_ROW_ERROR_CODES, rowErrorKey } from '../../features/catalog-xlsx/catalog-xlsx.types';
import { XLSX_TOOL_KEYS, XLSX_TOOLS } from '../../features/catalog-xlsx/xlsx-tools';
import { COUNT_KEYS } from '../../features/tobacco-sync/tobacco-sync-counts';
import { CONFLICT_REASONS } from '../../features/tobacco-sync/tobacco-sync-errors';
import { reasonKey, UNAVAILABLE_REASONS } from '../../features/tobacco-sync/tobacco-sync.types';
import {
  ACTION_TEXTS,
  CONFLICT_KEYS,
  FLAG_KEYS,
  PROVIDER_KEYS,
  STATEMENT_SECTIONS,
} from '../../features/activations/activations.types';
import { SERVICE_LABEL_KEYS } from '../../features/price-list/price-list.types';
import { ADDRESS_FIELDS } from '../../features/integrations';
import { RECEIPT_TYPES, SALE_BADGE_KEYS } from '../../features/sales/sale.types';
import { TAG_COLORS } from '../../features/crm/crm-definitions.types';
import { CRM_STATUSES, RFM_SEGMENTS } from '../../features/crm/crm.types';
import { crmCatalog } from '../../../testing/crm';
import { CODED_DIMENSIONS, DERIVED_COLUMNS } from '../../features/stats/stats-format';
import {
  ADVANCED_ITEMS,
  ADVANCED_MEASURES,
  ROW_ITEMS,
  SWITCHES,
  TGM_KINDS,
} from '../../features/stats/advanced-report/advanced-report-views';
import { COMPARE_QUERIES } from '../../features/stats/compare/compare-views';
import { PERIOD_PRESETS } from '../../features/stats/stats-period';
import { CALLOUT_KEYS } from '../../features/manual/manual-blocks';
import { issueKey } from '../../shared/bulk/bulk-reasons';
import { BULK_ISSUES } from '../../shared/bulk/bulk.types';
import {
  INTEGRATOR_PERMISSIONS,
  INTEGRATOR_STATUSES,
  integratorPermissionKey,
  KEY_STATES,
  JWK_PROBLEMS,
} from '../../features/integrators/integrator.types';
import { GRANT_STATUSES } from '../../features/groups/integrator-grants/integrator-grant.types';
import { flattenDictionary } from './dictionary';
import { SUPPORTED_LANGUAGES } from './language';

const ROOT = `${process.cwd()}`;

function files(dir: string, extension: string): { path: string; content: string }[] {
  return readdirSync(`${ROOT}/${dir}`, { withFileTypes: true, recursive: true })
    .filter(
      (entry) =>
        entry.isFile() && entry.name.endsWith(extension) && !entry.name.endsWith('.spec.ts'),
    )
    .map((entry) => {
      const path = `${entry.parentPath}/${entry.name}`;
      return { path, content: readFileSync(path, 'utf8') };
    });
}

function dictionary(language: string): ReadonlyMap<string, string> {
  return flattenDictionary(
    JSON.parse(readFileSync(`${ROOT}/public/i18n/${language}.json`, 'utf8')),
  );
}

const sources = [...files('src/app', '.ts'), ...files('src/app', '.html')];

function usedKeys(): { path: string; key: string }[] {
  const patterns = [/'([A-Z][A-Z0-9_.]*)'\s*\|\s*t\b/g, /\bt\(\s*'([A-Z][A-Z0-9_.]*)'/g];
  return sources.flatMap(({ path, content }) =>
    patterns.flatMap((pattern) => [...content.matchAll(pattern)].map((m) => ({ path, key: m[1] }))),
  );
}

describe('dictionaries', () => {
  it('scans some sources (guards against a broken scan)', () => {
    expect(sources.length).toBeGreaterThan(5);
    expect(usedKeys().length).toBeGreaterThan(0);
  });

  it.each([...SUPPORTED_LANGUAGES])(
    '%s defines every key used in templates and code',
    (language) => {
      const keys = dictionary(language);
      const missing = usedKeys().filter(({ key }) => !keys.has(key));
      expect(missing).toEqual([]);
    },
  );

  it('all supported dictionaries have the same set of keys', () => {
    const [first, ...others] = SUPPORTED_LANGUAGES;
    const reference = [...dictionary(first).keys()].sort();
    for (const language of others) {
      expect([...dictionary(language).keys()].sort()).toEqual(reference);
    }
  });

  it('defines a user message for every API and client error code', () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const keys = dictionary(language);
      for (const code of [...API_ERROR_CODES, ...CLIENT_ERROR_CODES]) {
        expect(keys.has(`ERRORS.API.${code}`)).toBe(true);
      }
    }
  });

  it('defines a message for every field issue and for the generic one', () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const keys = dictionary(language);
      for (const issue of [...FIELD_ISSUES, 'not-an-issue']) {
        expect(keys.has(issueMessageKey(issue))).toBe(true);
      }
    }
  });

  it('defines the texts whose keys are built at run time (features, integrations, catalogs, group actions)', () => {
    const keys = dictionary('it');
    const expected: string[] = [];
    for (const name of FEATURE_NAMES) {
      expected.push(featureTextKey(name, 'LABEL'), featureTextKey(name, 'DESCRIPTION'));
    }
    for (const provider of INTEGRATION_PROVIDERS) {
      expected.push(`INTEGRATION.${provider.toUpperCase()}`);
    }
    for (const section of GROUP_SECTIONS) {
      expected.push(`GROUP_SETTINGS.SECTION.${section.key}`);
      if (
        !['public-api', 'integrator-grants'].includes(section.path) &&
        section.path.match(/-|^taxes|^currencies/) !== null
      ) {
        for (const part of [
          'TITLE',
          'HINT',
          'NEW',
          'NEW_TITLE',
          'EDIT_TITLE',
          'DELETE_CONFIRM',
          'EMPTY',
          'EMPTY_MESSAGE',
        ]) {
          expected.push(`CATALOG.${section.key}.${part}`);
        }
      }
    }
    for (const action of ['SUSPEND', 'REACTIVATE', 'TRASH', 'RESTORE']) {
      for (const part of ['TITLE', 'CONFIRM', 'LABEL', 'DONE', 'ALREADY']) {
        expected.push(`GROUP_ACTIONS.${part}.${action}`);
      }
    }
    for (const key of ['CARDTYPES', 'POINTSCOLLECTIONS', 'OTHER']) {
      expected.push(`CATALOG.REFERENCED.${key}`);
    }
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the integrators, whose keys are built at run time: permissions, statuses, keys, refusals and transitions', () => {
    const keys = dictionary('it');
    const expected = [
      ...INTEGRATOR_PERMISSIONS.flatMap((permission) => [
        integratorPermissionKey(permission, 'LABEL'),
        integratorPermissionKey(permission, 'HINT'),
      ]),
      ...INTEGRATOR_STATUSES.map((status) => `INTEGRATORS.STATUS.${status.toUpperCase()}`),
      ...GRANT_STATUSES.map((status) => `INTEGRATOR_GRANTS.STATUS.${status.toUpperCase()}`),
      ...KEY_STATES.map((state) => `INTEGRATORS.KEYS.${state.toUpperCase()}`),
      ...JWK_PROBLEMS.map((problem) => `INTEGRATORS.KEY.JWK_ERROR.${problem.toUpperCase()}`),
      ...['SUSPEND', 'REACTIVATE', 'REVOKE'].flatMap((action) =>
        ['TITLE', 'MESSAGE', 'ACTION', 'DONE'].map((part) => `INTEGRATORS.TRANSITION.${action}.${part}`),
      ),
      ...[
        'CREATED',
        'UPDATED',
        'SUSPENDED',
        'REACTIVATED',
        'REVOKED',
        'KEY_ADDED',
        'KEY_REVOKED',
        'ASSERTION_REJECTED',
      ].map((action) => `ACTIVITY.ACTION.INTEGRATOR_${action}`),
      ...['CREATED', 'UPDATED', 'REVOKED', 'ACKNOWLEDGED'].map(
        (action) => `ACTIVITY.ACTION.INTEGRATOR_GRANT_${action}`,
      ),
      'ACTIVITY.ACTOR.INTEGRATOR',
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the manual callouts, whose keys come from a static map', () => {
    const keys = dictionary('it');
    expect(Object.keys(CALLOUT_KEYS).sort()).toEqual(['note', 'tip', 'warning']);
    expect(Object.values(CALLOUT_KEYS).filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the sales, whose keys are built at run time: badges, kinds and payments', () => {
    const keys = dictionary('it');
    const expected = [
      ...SALE_BADGE_KEYS.map((key) => `SALES.BADGE.${key}`),
      'SALES.BADGE.REFUNDED_NUMBERS',
      ...[...RECEIPT_TYPES, 'unknown'].map((type) => `SALES.TYPE.${type.toUpperCase()}`),
      ...['CASH', 'ELECTRONIC', 'CHEQUE', 'TICKETS', 'FIDELITYCREDIT', 'UNPAID'].map(
        (payment) => `SALES.PAYMENT.${payment}`,
      ),
      ...['SOLD', 'COUNT', 'AVERAGE', 'REFUNDED'].map((tile) => `SALES.TILE.${tile}`),
      ...[
        'NUMBER',
        'DATE',
        'TIME',
        'TOTAL',
        'COMPANY',
        'PLACE',
        'CASH_DESK',
        'OPERATOR',
        'TABLE',
      ].map((column) => `SALES.COLUMN.${column}`),
      ...['CODE', 'NAME', 'QUANTITY', 'UNIT_PRICE', 'DISCOUNT'].map(
        (column) => `SALES.PRODUCT.${column}`,
      ),
      ...['NUMBER', 'DATE', 'AMOUNT'].map((column) => `SALES.REFUND.${column}`),
      'CONTACTS.SECTION.PURCHASES',
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the statistics, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected = [
      ...PERIOD_PRESETS.map((preset) => `STATS.PERIOD.${preset.toUpperCase()}`),
      ...['INCOMPLETE', 'ORDER', 'TOOLONG', 'TIME'].map((issue) => `STATS.ISSUE.${issue}`),
      ...Object.entries(CODED_DIMENSIONS).flatMap(([dimension, values]) =>
        values.map((value) => `STATS.CODE.${dimension}.${value}`),
      ),
      // The columns of the pages built so far (the other keys of the catalog get a text with their page).
      ...[
        'orderChannel',
        'device',
        'posTerminal',
        'timeSlot',
        'weekday',
        'specificPayment',
        'specificPaymentAmount',
        'invoicePaymentMethod',
        'invoiceType',
        'invoicePaymentCount',
        'invoicePaymentAmount',
        'invoiceCount',
        'cash',
        'electronic',
        'cheque',
        'tickets',
        'fidelityCredit',
        'unpaid',
        'product',
        'productCode',
        'category',
        'rootCategory',
        'department',
        'productKind',
        'operator',
        'sentBy',
        'quantity',
        'lineRevenue',
        'lineNet',
        'commission',
        'marginAverage',
        'marginSimple',
        'tips',
        'tipsCount',
        'customer',
        'customersCount',
        'revenueShare',
        'productType',
        'winProduct',
        'winsCount',
        'winsAmount',
        'balance',
        ...Object.keys(DERIVED_COLUMNS),
      ].map((key) => `STATS.COLUMN.${key}`),
      ...['categories', 'products', 'kind', 'departments'].map(
        (tab) => `STATS.CATEGORIES.TAB.${tab}`,
      ),
      ...['takings', 'sent', 'sentProducts', 'sentCategories', 'tips'].map(
        (tab) => `STATS.OPERATORS.TAB.${tab}`,
      ),
      ...['customers', 'places'].map((tab) => `STATS.CUSTOMERS.TAB.${tab}`),
      ...['categories', 'products', 'wins'].map((tab) => `STATS.TGM.TAB.${tab}`),
      ...ADVANCED_ITEMS.map((item) => `STATS.ADVANCED.ITEM.${item}`),
      ...ADVANCED_MEASURES.map((measure) => `STATS.ADVANCED.MEASURE.${measure}`),
      ...[...ROW_ITEMS].map((item) => `STATS.ADVANCED.ROW.${item}`),
      ...SWITCHES.map((name) => `STATS.ADVANCED.SWITCH.${name}`),
      ...TGM_KINDS.map((kind) => `STATS.ADVANCED.TGM.${kind}`),
      ...['channels', 'settlement'].map((item) => `STATS.ADVANCED.NOTE.${item}`),
      ...['A', 'B'].map((side) => `STATS.COMPARE.SIDE_${side}`),
      ...COMPARE_QUERIES.map((query) => `STATS.COMPARE.SECTION.${query.id}`),
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the CRM, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected = [
      ...CRM_STATUSES.map((status) => `CRM.STATUS.${status}`),
      ...RFM_SEGMENTS.flatMap((segment) => [
        `CRM.SEGMENT.${segment}`,
        `CRM.SEGMENT_MEANING.${segment}`,
      ]),
      ...['quintiles', 'terciles'].map((method) => `CRM.RFM.METHOD.${method}`),
      ...['recency', 'frequency', 'monetary'].map((name) => `CRM.RFM.DIMENSION.${name}`),
      ...['1', '2-3', '4-9', '10+'].map((bucket) => `CRM.OVERVIEW.BUCKET.${bucket}`),
      ...[
        'BUCKET',
        'CUSTOMERS',
        'REVENUE',
        'SHARE',
        'MONTH',
        'SALES',
        'IDENTIFIED_SALES',
        'SALES_SHARE',
        'REVENUE_SHARE',
        'COPIES',
        'COHORT',
        'SEGMENT',
      ].map((column) => `CRM.OVERVIEW.COLUMN.${column}`),
      ...['active', 'new', 'returning', 'dormant'].map((figure) => `CRM.OVERVIEW.FIGURE.${figure}`),
      ...['CUSTOMERS', 'REVENUE', 'TOP10', 'TOP10_PERCENT'].map(
        (figure) => `CRM.OVERVIEW.CONCENTRATION_FIGURE.${figure}`,
      ),
      ...[
        'pointsEarned',
        'pointsUsed',
        'creditLoaded',
        'creditUsed',
        'activeCards',
        'prepaidInCirculation',
        'pointsHeld',
        'cardHolders',
      ].map((figure) => `CRM.OVERVIEW.LOYALTY_FIGURE.${figure}`),
      'CRM.OVERVIEW.LOYALTY_NOTE',
      'CRM.OVERVIEW.LOYALTY_PERIMETER',
      ...[
        'minVisits',
        'maxVisits',
        'minRevenue',
        'maxRevenue',
        'minDaysSinceLastVisit',
        'maxDaysSinceLastVisit',
      ].map((filter) => `CRM.CUSTOMERS.FILTER.${filter}`),
      ...[
        'NAME',
        'STATUS',
        'SEGMENT',
        'VISITS',
        'REVENUE',
        'AVERAGE_TICKET',
        'LAST_VISIT',
        'DAYS_SINCE',
        'MARGIN',
        'CONTACT',
        'POINTS',
        'CARDS',
      ].map((column) => `CRM.CUSTOMERS.COLUMN.${column}`),
      ...['customers', 'visits', 'sales', 'revenue'].map((total) => `CRM.CUSTOMERS.TOTAL.${total}`),
      ...[
        'visits',
        'visitsInPeriod',
        'sales',
        'revenue',
        'revenueInPeriod',
        'averageTicket',
        'averagePerVisit',
        'firstVisit',
        'lastVisit',
        'daysSinceLastVisit',
        'margin',
      ].map((figure) => `CRM.CARD.FIGURE.${figure}`),
      ...['weekday', 'timeSlot', 'orderChannel', 'paymentChannel'].map(
        (habit) => `CRM.CARD.HABIT.${habit}`,
      ),
      ...[
        'HABIT',
        'VALUE',
        'SHARE',
        'VISITS',
        'PRODUCT',
        'CODE',
        'QUANTITY',
        'MONTH',
        'REVENUE',
      ].map((column) => `CRM.CARD.COLUMN.${column}`),
      ...['birthday', 'hasEmail', 'hasPhone', 'points', 'cards'].map(
        (fact) => `CRM.CARD.CONTACT_FACT.${fact}`,
      ),
      ...['NAME', 'DATE', 'IN'].map((column) => `CRM.BIRTHDAYS.COLUMN.${column}`),
      'COMMON.YES',
      'COMMON.NO',
      'STATS.PARTIAL',
      'STATS.TOTAL',
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the CRM tags, rules and segments, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected = [
      ...crmCatalog().measures.map((measure) => `CRM.RULES.MEASURE.${measure.id}`),
      ...['gte', 'lte', 'eq', 'between', 'in', 'is', 'has', 'hasNot'].map(
        (operator) => `CRM.RULES.OPERATOR.${operator}`,
      ),
      ...['30d', '90d', 'window'].map((window) => `CRM.RULES.WINDOW.${window}`),
      ...TAG_COLORS.map((color) => `CRM.TAGS.COLOR.${color}`),
      ...['manual', 'automatic'].map((kind) => `CRM.TAGS.KIND.${kind}`),
      ...['dynamic', 'earned'].map((mode) => `CRM.TAGS.MODE.${mode}`),
      ...['manual', 'dynamic', 'earned'].flatMap((origin) => [
        `CRM.TAGS.ORIGIN.${origin}`,
        `CRM.TAGS.DEFINITION.${origin}`,
      ]),
      ...['place', 'product', 'tag', 'window'].map((reason) => `CRM.STALE.${reason}`),
      ...['tag', 'segment'].map((kind) => `CRM.STALE.KIND.${kind}`),
      ...['NAME', 'KIND', 'PLACES', 'STATE'].map((column) => `CRM.TAGS.COLUMN.${column}`),
      ...['NAME', 'DESCRIPTION', 'STATE'].map((column) => `CRM.SEGMENTS.COLUMN.${column}`),
      ...['all', 'any'].map((match) => `CRM.CUSTOMERS.TAG_MATCH.${match}`),
      ...['TAGS', 'TAG_MATCH', 'SAVED_SEGMENT'].map((filter) => `CRM.CUSTOMERS.FILTER.${filter}`),
      ...['SELECT', 'TAGS'].map((column) => `CRM.CUSTOMERS.COLUMN.${column}`),
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the public API keys, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected: string[] = [];
    for (const permission of PUBLIC_PERMISSIONS) {
      expected.push(permissionTextKey(permission, 'LABEL'), permissionTextKey(permission, 'HINT'));
    }
    for (const status of ['ACTIVE', 'REVOKED', 'EXPIRED']) {
      expected.push(`PUBLIC_API.STATUS.${status}`);
    }
    for (const kind of ['SYSTEM', 'ANONYMOUS', 'USER', 'STORE', 'API_KEY']) {
      expected.push(`ACTIVITY.ACTOR.${kind}`);
    }
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the security alerts, whose keys are chosen at run time', () => {
    const keys = dictionary('it');
    const expected = [
      'LAYOUT.ALERTS_ONE',
      'LAYOUT.ALERTS_OTHER',
      ...['NOTICE_ONE', 'NOTICE_OTHER', 'DETAIL', 'WINDOW_HOUR', 'WINDOW_DAY'].map(
        (part) => `ACTIVITY.ALERTS.${part}`,
      ),
      ...[
        'CODE_FOR_ACTIVE',
        'KEY_REPLACED',
        'MODE_REPORT',
        'MODE_ENFORCE',
        'SHOW',
        'MARK_SEEN',
        'SEEN_DONE',
        'REGION',
      ].map((part) => `ACTIVITY.ALERTS.${part}`),
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the tobacco synchronization chosen at run time: reasons, conflicts and counts', () => {
    const keys = dictionary('it');
    const expected = [
      ...[...UNAVAILABLE_REASONS, 'unknown'].map(reasonKey),
      ...CONFLICT_REASONS.map((reason) => `TOBACCO_SYNC.ERROR.CONFLICT.${reason}`),
      'TOBACCO_SYNC.ERROR.CONFLICT.other',
      ...COUNT_KEYS.map((key) => `TOBACCO_SYNC.COUNT.${key}`),
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the text of every problem code of the XLSX imports and nothing else under ROW_ERROR', () => {
    const keys = dictionary('it');
    expect(ALL_ROW_ERROR_CODES.map(rowErrorKey).filter((key) => !keys.has(key))).toEqual([]);
    const defined = [...keys.keys()].filter((key) => key.startsWith('CATALOG_XLSX.ROW_ERROR.'));
    expect(defined.sort()).toEqual(ALL_ROW_ERROR_CODES.map(rowErrorKey).sort());
    for (const field of ['INSERTED', 'UPDATED', 'REMOVED', 'UNCHANGED']) {
      expect(keys.has(`CATALOG_XLSX.COUNTS.${field}`)).toBe(true);
    }
  });

  it.each([...XLSX_TOOL_KEYS])(
    'defines the texts of the XLSX tool %s that the page builds at run time',
    (key) => {
      const keys = dictionary('it');
      const tool = XLSX_TOOLS[key];
      const expected = [
        'TITLE',
        'HINT',
        'TEMPLATE.TEXT',
        ...(tool.placesNote ? ['TEMPLATE.PLACES_NOTE'] : []),
        'EXPORT.TEXT',
        'EXPORT.REFERENCES',
        'EXPORT.IDS_HELP',
        'EXPORT.NAMES_HELP',
        'EXPORT.ACTION',
        'IMPORT.TEXT',
        'IMPORT.NOTE',
        'IMPORT.CONFIRM',
        'IMPORT.ERROR.TOO_MANY',
        'IMPORT.ERROR.BUSY',
        'DOWNLOAD_ERROR.TOO_LARGE',
        ...tool.sheets.map((sheet) => `SHEET.${sheet.toUpperCase()}`),
        ...tool.rules.map((rule) => `RULES.${rule}`),
      ].map((suffix) => `${tool.prefix}.${suffix}`);
      expect(expected.filter((text) => !keys.has(text))).toEqual([]);
    },
  );

  it('defines the names of the e-mail template models, whose keys are built at run time', () => {
    const keys = dictionary('it');
    expect(TEMPLATE_MODELS.filter((model) => !keys.has(model.labelKey))).toEqual([]);
  });

  it('defines the names of the columns of the tobacco price list a refused import points at, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const columns = [
      'category',
      'code',
      'name',
      'shortName',
      'priceKg',
      'price',
      'unitWeight',
      'numPieces',
      'description',
    ];
    const problems = importProblems([
      ...columns.map((field) => ({ field: `rows[2].${field}`, issue: 'type' })),
      { field: 'rows[2].barcodes[0].barcode', issue: 'type' },
      { field: 'rows[2].barcodes[0].quantity', issue: 'type' },
    ]);
    expect(problems).toHaveLength(columns.length + 2);
    expect(problems.filter((problem) => !keys.has(problem.columnKey))).toEqual([]);
  });

  it('defines the texts of the point of sale, the permission modules and the form sections', () => {
    const keys = dictionary('it');
    const expected: string[] = [];
    for (const flag of POS_FLAGS) {
      expected.push(`USERS.POS.GRANT.${posKey(flag)}`);
    }
    for (const group of POS_GRANT_GROUPS) {
      expected.push(`USERS.POS.GRANT_GROUP.${group.id}`);
    }
    for (const group of POS_OPTION_GROUPS) {
      expected.push(`USERS.POS.OPTION_GROUP.${group.id}`);
    }
    for (const option of POS_BOOLEAN_OPTIONS) {
      expected.push(`USERS.POS.OPTION.${posKey(option)}`);
    }
    for (const device of AUTOMATIC_CASH_DEVICES) {
      expected.push(`USERS.POS.DEVICE.${posKey(device)}`);
      for (const flag of AUTOMATIC_CASH[device]) {
        expected.push(`USERS.POS.AUTOMATIC_FLAG.${posKey(flag)}`);
      }
    }
    for (const name of POS_CHOICE_NAMES) {
      expected.push(`USERS.POS.CHOICE.${posKey(name)}`);
      const numeric =
        name.startsWith('rooms') ||
        name === 'handheldTextZoom' ||
        name === 'handheldCategoriesRows';
      for (const value of POS_CHOICES[name].filter((item) => item !== '' && !numeric)) {
        expected.push(
          `USERS.POS.CHOICE_VALUE.${posKey(name)}.${value.toUpperCase().replace(/-/g, '_')}`,
        );
      }
    }
    for (const module of PERMISSION_MODULES) {
      expected.push(`USERS.MODULE.${module.toUpperCase()}`);
    }
    for (const section of ['PROFILE', 'ACCESS', 'SCOPE', 'PERMISSIONS', 'POS', 'SHIFTS']) {
      expected.push(`USERS.SECTION.${section}`);
    }
    for (const day of SHIFT_DAY_KEYS) {
      expected.push(`USERS.SHIFTS.DAY.${day}`);
    }
    for (const problem of ['TYPE', 'READ', 'SIZE']) {
      expected.push(`AVATAR.PROBLEM.${problem}`);
    }
    for (const part of ['START', 'END']) {
      expected.push(`USERS.SHIFTS.SLOT_${part}`);
    }
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the fidelity, favorites and promotion pages, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected: string[] = [];
    for (const kind of [
      'CARD_TYPES',
      'POINTS_COLLECTIONS',
      'PRIZE_CATALOGUES',
      'PRODUCT_FAVORITES',
      'PROMOTIONS',
    ]) {
      for (const part of [
        'TITLE',
        'HINT',
        'NEW',
        'NEW_TITLE',
        'EDIT_TITLE',
        'DELETE_CONFIRM',
        'EMPTY',
        'EMPTY_MESSAGE',
      ]) {
        expected.push(`CATALOG.${kind}.${part}`);
      }
    }
    for (const value of ['TAX_INCLUDED', 'TAX_EXCLUDED']) {
      expected.push(`CATALOG.PROMOTIONS.AMOUNT_TAX.${value}`);
    }
    for (const value of ['ONLY_N', 'ALL']) {
      expected.push(`CATALOG.PROMOTIONS.SELECTION.${value}`);
    }
    for (const value of ['ON_TOTAL', 'ON_PRODUCTS', 'ON_CATEGORIES']) {
      expected.push(`CATALOG.PROMOTIONS.DISCOUNT_TYPE.${value}`);
    }
    for (const value of ['PERCENTAGE', 'AMOUNT']) {
      expected.push(`CATALOG.PROMOTIONS.DISCOUNT_VALUE_TYPE.${value}`);
    }
    for (const section of PROMOTION_SECTIONS) {
      expected.push(`CATALOG.PROMOTIONS.SECTION.${section.toUpperCase()}`);
    }
    for (const value of ['MULTI', 'MONO']) {
      expected.push(`CATALOG.CARD_TYPES.PREPAID.${value}`);
    }
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the names of the fields of the address of the coordinates, whose keys are built at run time', () => {
    const keys = dictionary('it');
    expect(
      ADDRESS_FIELDS.map((field) => `INTEGRATIONS.COORDINATES.FIELD.${field.toUpperCase()}`).filter(
        (key) => !keys.has(key),
      ),
    ).toEqual([]);
  });

  it('defines the role names, whose keys are built at run time', () => {
    for (const role of ['PSA', 'D', 'SA', 'CA', 'PA', 'E']) {
      expect(dictionary('it').has(`ROLE.${role}`)).toBe(true);
    }
  });

  it('defines the texts of the bulk actions, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected = [
      ...BULK_ISSUES.map((issue) => issueKey(issue)),
      'BULK.ISSUE.UNKNOWN',
      'BULK.SELECT_ALL',
      'BULK.SELECTED',
      'BULK.MORE',
      'BULK.BLOCKS',
      'BULK.SUMMARY.TITLE',
      'BULK.SUMMARY.SKIPPED',
      'BULK.SUMMARY.INTERRUPTED',
    ];
    for (const issue of BULK_ISSUES) {
      expect(issueKey(issue)).toBe(
        `BULK.ISSUE.${issue.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`,
      );
    }
    for (const prefix of [
      'COMPANIES.BULK.TRASH',
      'PLACES.BULK.TRASH',
      'GROUPS.BULK.TRASH',
      'DOCUMENTS.BULK.DELETE',
      'WAREHOUSE.BULK.CANCEL',
      'SALES.BULK.RESET',
      'PRODUCT_CATEGORIES.BULK.DELETE',
      'PRODUCT_CATALOG.DEPARTMENTS.BULK.DELETE',
      'PRODUCT_CATALOG.BRANDS.BULK.DELETE',
    ]) {
      for (const part of ['TITLE', 'CONFIRM', 'NOTE', 'LABEL', 'DONE']) {
        expected.push(`${prefix}.${part}`);
      }
    }
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });
});

/**
 * Visible text in templates must come from the dictionary. Text outside interpolations is only
 * allowed for the listed (path, text) exceptions, each with its justification.
 */
const HARD_WIRED_TEXT_EXCEPTIONS: { path: string; text: string; reason: string }[] = [];

describe('templates', () => {
  it('contain no hard-wired visible text outside interpolations', () => {
    const offenders: string[] = [];
    for (const { path, content } of sources.filter((s) => s.path.endsWith('.html'))) {
      const stripped = content
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\{\{[\s\S]*?\}\}/g, '')
        .replace(
          /@(if|else if|for|switch|case|default|empty|defer|placeholder|loading|error)\b[^{]*\{/g,
          '',
        )
        .replace(/@else\s*\{/g, '')
        .replace(/@let\s[^;]*;/g, '');
      for (const [, text] of stripped.matchAll(/>([^<>]+)</g)) {
        const trimmed = text.replace(/[{}]/g, '').trim();
        const allowed = HARD_WIRED_TEXT_EXCEPTIONS.some(
          (e) => path.endsWith(e.path) && e.text === trimmed,
        );
        if (trimmed !== '' && !allowed) {
          offenders.push(`${path}: ${trimmed}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('defines the texts of the company pages, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected: string[] = [];
    for (const section of COMPANY_SECTIONS) {
      expected.push(`COMPANIES.SECTION.${section.key}`);
    }
    for (const flag of ECOMMERCE_FLAGS) {
      expected.push(
        `COMPANIES.CUSTOMER_APP.FLAG.${flag.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`,
      );
    }
    for (const action of ['TRASH', 'RESTORE', 'DELETE']) {
      for (const part of ['TITLE', 'CONFIRM', 'LABEL', 'DONE']) {
        expected.push(`COMPANIES.ACTION.${part}.${action}`);
      }
    }
    for (const code of ['SU', 'SM']) {
      expected.push(`COMPANIES.E_INVOICING.SHAREHOLDERS.${code}`);
    }
    for (const code of ['LS', 'LN']) {
      expected.push(`COMPANIES.E_INVOICING.LIQUIDATION.${code}`);
    }
    for (const key of [
      'COMPANIES.NUMBERING.CERVED_HINT',
      'COMPANIES.RESERVED_NOTE',
      'COMPANIES.NUMBERING.PREFIX',
      'COMPANIES.NUMBERING.SUFFIX',
      'COMPANIES.STATUS.ACTIVE',
      'COMPANIES.STATUS.DISABLED',
      'COMPANIES.NEW_TITLE',
      'COMPANIES.CREATE',
      'COMPANIES.MEDIA.FILE_TYPE',
      'COMPANIES.MEDIA.FILE_SIZE',
    ]) {
      expected.push(key);
    }
    for (const part of [
      'TOO_LARGE',
      'UNSUPPORTED',
      'INVALID',
      'RATE_LIMITED',
      'RATE_LIMITED_WAIT',
      'UNAVAILABLE',
    ]) {
      expected.push(`COMPANIES.MEDIA.UPLOAD_ERROR.${part}`);
    }
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the place page, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected = [
      ...PLACE_TABS.map((tab) => `PLACES.SECTION.${tab.key}`),
      ...SETTINGS_ENTRIES.map((entry) => `PLACES.MENU.${entry.key}`),
      ...SETTINGS_MENU_GROUPS.map((group) => `PLACES.MENU_GROUP.${group}`),
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('defines the texts of the activations, whose keys are built at run time', () => {
    const keys = dictionary('it');
    const expected = [
      ...Object.values(SERVICE_LABEL_KEYS),
      ...Object.values(FLAG_KEYS),
      ...Object.values(PROVIDER_KEYS),
      ...['MONTH', 'ORDER'].map((part) => `ACTIVATIONS.DETAIL.ERROR.${part}`),
      ...['INVOICES', 'DETAIL'].map((part) => `ACTIVATIONS.TAB.${part}`),
      ...Object.values(CONFLICT_KEYS),
      ...Object.values(ACTION_TEXTS).flatMap((texts) => Object.values(texts)),
      ...STATEMENT_SECTIONS.map((id) => `ACTIVATIONS.STATEMENT.TAB.${id.toUpperCase()}`),
    ];
    expect(expected.length).toBeGreaterThan(20);
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });
});
