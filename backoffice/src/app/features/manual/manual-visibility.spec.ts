import { MANUAL_CHAPTERS, MANUAL_FILES } from '../../../testing/manual';
import {
  chapterTree,
  explainsVisible,
  inlineText,
  readingOrder,
  visibleBlocks,
  visibleChapters,
  visibleSectionIds,
} from './manual-visibility';
import { ManualChapterMeta, ManualInline } from './manual.types';

const ids = (chapters: readonly ManualChapterMeta[]) => chapters.map((chapter) => chapter.id);

describe('explainsVisible', () => {
  it('is true for something that explains no entry, whatever the user sees', () => {
    expect(explainsVisible([], new Set())).toBe(true);
  });

  it('needs the user to see at least one of the entries it explains', () => {
    expect(explainsVisible(['a', 'b'], new Set(['b']))).toBe(true);
    expect(explainsVisible(['a', 'b'], new Set(['c']))).toBe(false);
  });
});

describe('visibleChapters', () => {
  it('keeps the chapters whose entries the user sees, in order', () => {
    expect(ids(visibleChapters(MANUAL_CHAPTERS, new Set(['products-list'])))).toEqual([
      'intro',
      'catalog',
    ]);
    expect(
      ids(visibleChapters(MANUAL_CHAPTERS, new Set(['products-list', 'products-new', 'dealers']))),
    ).toEqual(['intro', 'catalog', 'catalog-new', 'dealers']);
  });

  it('hides a child whose parent is hidden, even if the child is allowed', () => {
    expect(ids(visibleChapters(MANUAL_CHAPTERS, new Set(['products-new'])))).toEqual(['intro']);
  });
});

describe('chapterTree and readingOrder', () => {
  it('nests the children under their parent and reads each parent before its children', () => {
    const tree = chapterTree(MANUAL_CHAPTERS);
    expect(tree.map((node) => [node.chapter.id, ids(node.children.map((c) => c.chapter))])).toEqual([
      ['intro', []],
      ['catalog', ['catalog-new']],
      ['dealers', []],
    ]);
    expect(ids(readingOrder(tree))).toEqual(['intro', 'catalog', 'catalog-new', 'dealers']);
  });

  it('leaves out a chapter whose parent is not in the list', () => {
    expect(chapterTree([{ ...MANUAL_CHAPTERS[2] }])).toEqual([]);
  });
});

describe('visibleSectionIds and visibleBlocks', () => {
  const intro = MANUAL_CHAPTERS[0];

  it('shows every section of a user who sees what they explain', () => {
    expect([...visibleSectionIds(intro.sections, new Set(['dealers']))]).toEqual(
      intro.sections.map((s) => s.id),
    );
  });

  it('hides a restricted section and every deeper section under it, up to the next of its level', () => {
    expect([...visibleSectionIds(intro.sections, new Set())]).toEqual([
      'general',
      'general-detail',
      'deep',
      'after',
    ]);
  });

  it('drops the blocks of a hidden section, headings included, and keeps the rest in order', () => {
    const sections = visibleSectionIds(intro.sections, new Set());
    const kept = visibleBlocks(MANUAL_FILES['intro'].blocks, sections);
    const headings = kept.flatMap((block) => (block.type === 'heading' ? [block.id] : []));
    expect(headings).toEqual(['general', 'general-detail', 'deep', 'after']);
    expect(JSON.stringify(kept)).not.toContain('SEGRETO');
    expect(kept[0].type).toBe('paragraph');
  });

  it('drops a heading the index does not know (it fails closed)', () => {
    const kept = visibleBlocks(MANUAL_FILES['intro'].blocks, new Set(['general']));
    expect(kept.flatMap((block) => (block.type === 'heading' ? [block.id] : []))).toEqual([
      'general',
    ]);
  });
});

describe('inlineText', () => {
  it('flattens every inline type to its plain text', () => {
    const inlines: ManualInline[] = [
      { type: 'text', text: 'a ' },
      { type: 'strong', children: [{ type: 'text', text: 'b' }] },
      { type: 'break' },
      { type: 'em', children: [{ type: 'text', text: 'c' }] },
      { type: 'code', text: ' d ' },
      {
        type: 'link',
        target: { kind: 'entry', entry: 'x' },
        children: [{ type: 'text', text: 'e' }],
      },
    ];
    expect(inlineText(inlines)).toBe('a b c d e');
  });
});
