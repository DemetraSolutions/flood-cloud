import { ADVANCED_REPORT_GUIDES } from './advanced-report.ts';
import { CATEGORIES_GUIDES } from './categories.ts';
import { CHANNELS_GUIDES } from './channels.ts';
import { COMPARE_GUIDES } from './compare.ts';
import { CRM_GUIDES } from './crm.ts';
import { CUSTOMERS_GUIDES } from './customers.ts';
import { DASHBOARD_GUIDES } from './dashboard.ts';
import { DEVICES_GUIDES } from './devices.ts';
import { GLOSSARY_GUIDES } from './glossary.ts';
import { checkedGuides, localizedGuides } from './guide.ts';
import type { LocalizedGuide } from './guide.ts';
import { OPERATORS_GUIDES } from './operators.ts';
import { PAYMENTS_GUIDES } from './payments.ts';
import { SALES_GUIDES } from './sales.ts';
import { TGM_GUIDES } from './tgm.ts';
import { TIME_SLOTS_GUIDES } from './time-slots.ts';

/** Every guide of the service, validated when the module loads (a duplicate id, a broken pattern, an empty language, a related guide that does not exist or a bold mark left open stops the service from starting). */
export const GUIDES = checkedGuides([...GLOSSARY_GUIDES, ...DASHBOARD_GUIDES, ...SALES_GUIDES, ...PAYMENTS_GUIDES, ...TIME_SLOTS_GUIDES, ...CATEGORIES_GUIDES, ...CHANNELS_GUIDES, ...DEVICES_GUIDES, ...OPERATORS_GUIDES, ...CUSTOMERS_GUIDES, ...TGM_GUIDES, ...COMPARE_GUIDES, ...ADVANCED_REPORT_GUIDES, ...CRM_GUIDES]);

/**
 * Every guide in one language: the glossary and the guides of each page, in the order of the registry.
 *
 * @param lang The language of the token (`it` gives Italian, any other gives English).
 * @returns The guides with their title and text in that language.
 */
export function guidesFor(lang: string): LocalizedGuide[] {
  return localizedGuides(GUIDES, lang);
}
