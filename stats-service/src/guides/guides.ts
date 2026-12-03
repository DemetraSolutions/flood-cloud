import { DASHBOARD_GUIDES } from './dashboard.ts';
import { checkedGuides, localizedGuides } from './guide.ts';
import type { LocalizedGuide } from './guide.ts';
import { GLOSSARY_GUIDES } from './glossary.ts';

/** Every guide of the service, validated when the module loads (a duplicate id, a broken pattern, an empty language, a related guide that does not exist or a bold mark left open stops the service from starting). */
export const GUIDES = checkedGuides([...GLOSSARY_GUIDES, ...DASHBOARD_GUIDES]);

/**
 * Every guide in one language: the glossary and the guides of each page, in the order of the registry.
 *
 * @param lang The language of the token (`it` gives Italian, any other gives English).
 * @returns The guides with their title and text in that language.
 */
export function guidesFor(lang: string): LocalizedGuide[] {
  return localizedGuides(GUIDES, lang);
}
