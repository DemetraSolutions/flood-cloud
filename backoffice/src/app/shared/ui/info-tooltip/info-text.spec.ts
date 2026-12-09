import { InfoListBlock, parseInfoSpans, parseInfoText } from './info-text';

describe('info-text', () => {
  describe('parseInfoSpans', () => {
    it('answers one plain span for a line without bold text', () => {
      expect(parseInfoSpans('It helps to decide.')).toEqual([
        { text: 'It helps to decide.', strong: false },
      ]);
    });

    it('recognises a bold lead followed by the rest of the sentence', () => {
      expect(parseInfoSpans('**If wide:** be careful.')).toEqual([
        { text: 'If wide:', strong: true },
        { text: ' be careful.', strong: false },
      ]);
    });

    it('recognises several bold spans in the same line', () => {
      expect(parseInfoSpans('between **today** and **tomorrow**')).toEqual([
        { text: 'between ', strong: false },
        { text: 'today', strong: true },
        { text: ' and ', strong: false },
        { text: 'tomorrow', strong: true },
      ]);
    });

    it('keeps the text intact when the bold is not closed', () => {
      expect(parseInfoSpans('value **not closed')).toEqual([
        { text: 'value **not closed', strong: false },
      ]);
    });

    it('ignores an empty bold instead of producing an empty span', () => {
      expect(parseInfoSpans('before ****after')).toEqual([
        { text: 'before ', strong: false },
        { text: 'after', strong: false },
      ]);
    });

    it('answers no span for an empty line', () => {
      expect(parseInfoSpans('')).toEqual([]);
    });
  });

  describe('parseInfoText', () => {
    it('renders a text without several lines as one paragraph', () => {
      expect(parseInfoText('One sentence.')).toEqual([
        { kind: 'paragraph', spans: [{ text: 'One sentence.', strong: false }] },
      ]);
    });

    it('answers no block for an empty text', () => {
      expect(parseInfoText('')).toEqual([]);
      expect(parseInfoText('   ')).toEqual([]);
    });

    it('recognises headings, paragraphs and lists in reading order', () => {
      const blocks = parseInfoText(
        'What it is for.\n**What you see**\n- first item\n- second item\nA final note.',
      );

      expect(blocks.map((block) => block.kind)).toEqual([
        'paragraph',
        'heading',
        'list',
        'paragraph',
      ]);
      expect(blocks[1]).toEqual({ kind: 'heading', text: 'What you see' });
      expect(blocks[2]).toEqual({
        kind: 'list',
        items: [[{ text: 'first item', strong: false }], [{ text: 'second item', strong: false }]],
      });
    });

    it('groups consecutive items in one list and closes it at the next line', () => {
      const blocks = parseInfoText('- one\n- two\nparagraph\n- three');

      expect(blocks.map((block) => block.kind)).toEqual(['list', 'paragraph', 'list']);
      expect((blocks[0] as InfoListBlock).items).toHaveLength(2);
      expect((blocks[2] as InfoListBlock).items).toHaveLength(1);
    });

    it('closes a list at a blank line and ignores blank lines and edge spaces', () => {
      expect(parseInfoText('\n  First paragraph.  \n\n  - item  \n\n- other')).toEqual([
        { kind: 'paragraph', spans: [{ text: 'First paragraph.', strong: false }] },
        { kind: 'list', items: [[{ text: 'item', strong: false }]] },
        { kind: 'list', items: [[{ text: 'other', strong: false }]] },
      ]);
    });

    it('treats a bold line followed by more text as a paragraph', () => {
      expect(parseInfoText('**Warning:** only when closed.')[0].kind).toBe('paragraph');
    });
  });
});
