import type { CustomerData } from '../auth/internal-token.ts';
import { ADVANCED_REPORT_GUIDES } from './advanced-report.ts';
import { CATEGORIES_GUIDES } from './categories.ts';
import { CHANNELS_GUIDES } from './channels.ts';
import { COMPARE_GUIDES } from './compare.ts';
import { CRM_GUIDES } from './crm.ts';
import { CUSTOMERS_GUIDES } from './customers.ts';
import { DASHBOARD_GUIDES } from './dashboard.ts';
import { DEVICES_GUIDES } from './devices.ts';
import { GLOSSARY_GUIDES } from './glossary.ts';
import { aggregateGuide, checkedGuides, localizedGuides } from './guide.ts';
import type { LocalizedGuide } from './guide.ts';
import { OPERATORS_GUIDES } from './operators.ts';
import { PAYMENTS_GUIDES } from './payments.ts';
import { SALES_GUIDES } from './sales.ts';
import { TGM_GUIDES } from './tgm.ts';
import { TIME_SLOTS_GUIDES } from './time-slots.ts';

/** The guides that never speak of the customers, in the order of the registry, before and after the ones of the customers. */
const BEFORE_CUSTOMERS = [...GLOSSARY_GUIDES, ...DASHBOARD_GUIDES, ...SALES_GUIDES, ...PAYMENTS_GUIDES, ...TIME_SLOTS_GUIDES, ...CATEGORIES_GUIDES, ...CHANNELS_GUIDES, ...DEVICES_GUIDES, ...OPERATORS_GUIDES];
const AFTER_CUSTOMERS = [...TGM_GUIDES, ...COMPARE_GUIDES, ...ADVANCED_REPORT_GUIDES];

/** Every guide of the service, validated when the module loads (a duplicate id, a broken pattern, an empty language, a related guide that does not exist or a bold mark left open stops the service from starting). */
export const GUIDES = checkedGuides([...BEFORE_CUSTOMERS, ...CUSTOMERS_GUIDES, ...AFTER_CUSTOMERS, ...CRM_GUIDES]);

/**
 * The guides a token that never reads data of the customers (`customerData: 'aggregate'`) gets: the ones of the customers and of the CRM are left out, and the lines of the others that speak of the filter `customers` are changed
 * or removed. Built by construction from the guides that do not depend on the customers, and validated on its own (so no guide here relates to one that is not).
 */
export const AGGREGATE_GUIDES = checkedGuides([...BEFORE_CUSTOMERS, ...AFTER_CUSTOMERS].map(aggregateGuide));

/**
 * Every guide in one language: the glossary and the guides of each page, in the order of the registry.
 *
 * @param lang The language of the token (`it` gives Italian, any other gives English).
 * @param customerData What the token may read about the customers: `aggregate` gets {@link AGGREGATE_GUIDES}, with nothing about the customers.
 * @returns The guides with their title and text in that language.
 */
export function guidesFor(lang: string, customerData: CustomerData): LocalizedGuide[] {
  return localizedGuides(customerData === 'full' ? GUIDES : AGGREGATE_GUIDES, lang);
}
