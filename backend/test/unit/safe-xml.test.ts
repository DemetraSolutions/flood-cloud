import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { XML_LIMITS, XmlError, decodeXmlBytes, parseXml, parseXmlBytes } from '../../src/shared/safe-xml/safe-xml.ts';
import type { XmlElement } from '../../src/shared/safe-xml/safe-xml.ts';

const refused = (action: () => unknown, code: string) => assert.throws(action, (error: unknown) => error instanceof XmlError && error.code === code && !error.message.includes('SECRET'));
const shape = (element: XmlElement): unknown => [element.name, element.text, element.children.map(shape)];

describe('the reader of XML', () => {
  it('reads elements, text, attributes, comments, instructions, CDATA and references, ignoring the prefixes of names', () => {
    const root = parseXml(
      `<?xml version="1.0" encoding="UTF-8"?>\n<?xml-stylesheet type="text/xsl" href="http://example.test/x.xsl"?>\n<!-- a comment -->\n<p:Root xmlns:p="urn:x" versione='FPR12' note="a &amp; b &#65;&#x42;">\n  <p:A>one &lt;1&gt; &quot;q&quot; &apos;a&apos;</p:A><B><![CDATA[<raw> & text]]></B><C/><D a="1"></D><!-- inner --><?pi data?><E>\n</E>\n</p:Root>\n<!-- after -->\n`,
    );
    assert.equal(root.name, 'Root');
    assert.equal(root.attributes.get('versione'), 'FPR12');
    assert.equal(root.attributes.get('note'), 'a & b AB');
    assert.deepEqual(shape(root), ['Root', '', [['A', 'one <1> "q" \'a\'', []], ['B', '<raw> & text', []], ['C', '', []], ['D', '', []], ['E', '\n', []]]]);
    assert.equal(root.children[3]!.attributes.get('a'), '1');
    // A reference to an emoji by its code point, and the text of an element split by a comment.
    assert.equal(parseXml('<a>x&#x1F600;y<!--c-->z</a>').text, 'x😀yz');
    // Leading white space before the root is fine; the same before the declaration is not.
    assert.equal(parseXml('  \n<a/>').name, 'a');
  });

  it('refuses every DTD, entity declaration and any reference that is not predefined or numeric', () => {
    const attacks = [
      '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>',
      '<?xml version="1.0"?><!DOCTYPE a SYSTEM "http://example.test/a.dtd"><a/>',
      '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]><lolz>&lol2;</lolz>',
      '<a><!ENTITY x "y"></a>',
      '<a><!ELEMENT b ANY></a>',
      '<a><!ATTLIST b c CDATA #IMPLIED></a>',
      '<!doctype a><a/>',
    ];
    for (const attack of attacks) {
      refused(() => parseXml(attack), 'doctype');
    }
    for (const reference of ['&x;', '&nbsp;', '&#0;', '&#xD800;', '&#1114112;', '&#8;', '&;', '&', '&amp', '&#x;', '&verylongname;', '&#12345678;']) {
      refused(() => parseXml(`<a>${reference}</a>`), 'entity');
      refused(() => parseXml(`<a b="${reference}"/>`), 'entity');
    }
  });

  it('refuses what is not well formed', () => {
    const broken = [
      '',
      '   ',
      'text',
      '<a>',
      '<a></b>',
      '<a><b></a></b>',
      '<a/><b/>',
      '<a/>text',
      'text<a/>',
      '<a>one<b/>two</a>',
      '<a b></a>',
      '<a b=1/>',
      '<a b="1" b="2"/>',
      '<a b="1"c="2"/>',
      '<a b="<"/>',
      '<a b="1/>',
      '<a b=/>',
      '<a /x>',
      '<a/ >',
      '<1a/>',
      '<a:b:c/>',
      '<a',
      '<a b',
      '</a>',
      '<a>]]></a>',
      '<a><![CDATA[x</a>',
      '<![CDATA[x]]><a/>',
      '<a><!-- x</a>',
      '<a><?pi x</a>',
      '<a><? x?></a>',
      '<a> <?xml version="1.0"?> </a>',
      ' <?xml version="1.0"?><a/>',
      '<a/><?xml version="1.0"?>',
      '<a>\u0001</a>',
      '<a>\u0000</a>',
      '<a></ a b>',
      '<a></a b>',
      '<a b="x"',
      '<a b="x" ',
      '<?xml version="1.0"?',
    ];
    for (const text of broken) {
      assert.throws(() => parseXml(text), (error: unknown) => error instanceof XmlError && ['syntax', 'doctype'].includes(error.code), JSON.stringify(text));
    }
    refused(() => parseXml('<a/><!-- x'), 'syntax');
    // A comment, an instruction and white space after the root are fine.
    assert.equal(parseXml('<a/><!-- x --><?pi?> \n').name, 'a');
  });

  it('enforces the limits on depth, elements, attributes, names, attribute values and size', () => {
    const limits = { ...XML_LIMITS, maxDepth: 3, maxElements: 5, maxAttributes: 2, maxNameLength: 4, maxAttributeLength: 5, maxBytes: 60 };
    assert.equal(parseXml('<a><b><c/></b></a>', limits).name, 'a');
    refused(() => parseXml('<a><b><c><d/></c></b></a>', limits), 'depth');
    refused(() => parseXml('<a><b/><b/><b/><b/><b/></a>', limits), 'tooMany');
    refused(() => parseXml('<a x="1" y="2" z="3"/>', limits), 'tooMany');
    refused(() => parseXml('<abcde/>', limits), 'syntax');
    refused(() => parseXml('<a x="123456"/>', limits), 'syntax');
    refused(() => parseXml(`<a>${'x'.repeat(100)}</a>`, limits), 'tooLarge');
    refused(() => parseXmlBytes(Buffer.alloc(61, 0x61), limits), 'tooLarge');
  });

  it('never overflows the stack on a deep document and is not slow on a large one', () => {
    const depth = 200_000;
    refused(() => parseXml(`${'<a>'.repeat(depth)}${'</a>'.repeat(depth)}`, { ...XML_LIMITS, maxBytes: 10_000_000 }), 'depth');
    const many = `<r>${'<i>1</i>'.repeat(100_000)}</r>`;
    const started = Date.now();
    assert.equal(parseXml(many).children.length, 100_000);
    assert.ok(Date.now() - started < 2000);
    // A billion-laughs shaped file is refused at its first line, never expanded.
    refused(() => parseXml('<!DOCTYPE lolz [<!ENTITY lol "SECRET"><!ENTITY lol1 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]><lolz>&lol1;</lolz>'), 'doctype');
  });

  it('decodes UTF-8 (with or without the mark), ISO-8859-1 and windows-1252, and refuses the rest', () => {
    assert.equal(decodeXmlBytes(Buffer.from('<a>è€</a>')), '<a>è€</a>');
    assert.equal(decodeXmlBytes(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<a>è</a>')])), '<a>è</a>');
    assert.equal(decodeXmlBytes(Buffer.from('<?xml version="1.0" encoding="utf-8"?><a>è</a>')), '<?xml version="1.0" encoding="utf-8"?><a>è</a>');
    assert.equal(decodeXmlBytes(Buffer.from("<?xml version='1.0' encoding='US-ASCII'?><a>x</a>")).length > 0, true);
    for (const label of ['ISO-8859-1', 'latin1', 'windows-1252', 'CP1252']) {
      const bytes = Buffer.concat([Buffer.from(`<?xml version="1.0" encoding="${label}"?><a>`), Buffer.from([0xe8, 0x80]), Buffer.from('</a>')]);
      assert.equal(parseXmlBytes(bytes).text, 'è€', label);
    }
    for (const bytes of [
      Buffer.from([0xfe, 0xff, 0x00, 0x3c]),
      Buffer.from([0xff, 0xfe, 0x3c, 0x00]),
      Buffer.from([0x00, 0x3c, 0x00, 0x61]),
      Buffer.from([0x3c, 0x00, 0x61, 0x00]),
      Buffer.from('<?xml version="1.0" encoding="UTF-16"?><a/>'),
      Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><a/>'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a/>')]),
      Buffer.from([0x3c, 0x61, 0x3e, 0xc3, 0x28, 0x3c, 0x2f, 0x61, 0x3e]),
      Buffer.from([0x3c, 0x61, 0x3e, 0xe8, 0x3c, 0x2f, 0x61, 0x3e]),
    ]) {
      refused(() => parseXmlBytes(bytes), 'encoding');
    }
  });

  it('survives truncations and mutations of a real-shaped document without throwing anything but XmlError', () => {
    const document = `<?xml version="1.0" encoding="UTF-8"?><p:FatturaElettronica xmlns:p="urn:x" versione="FPR12"><A b="1">t&amp;<![CDATA[c]]></A><!--c--><?pi?><B><C/></B></p:FatturaElettronica>`;
    for (let size = 0; size < document.length; size += 1) {
      assert.throws(() => parseXml(document.slice(0, size)), (error: unknown) => error instanceof XmlError, `cut at ${String(size)}`);
    }
    assert.equal(parseXml(document).name, 'FatturaElettronica');
    let seed = 12345;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const alphabet = '<>/&;!?-[]"\'= abcAB1#x:\n';
    for (let round = 0; round < 3000; round += 1) {
      const chars = [...document];
      for (let edit = 0; edit < 1 + Math.floor(random() * 4); edit += 1) {
        const at = Math.floor(random() * chars.length);
        const kind = random();
        if (kind < 0.4) {
          chars[at] = alphabet[Math.floor(random() * alphabet.length)]!;
        } else if (kind < 0.7) {
          chars.splice(at, 1);
        } else {
          chars.splice(at, 0, alphabet[Math.floor(random() * alphabet.length)]!);
        }
      }
      try {
        parseXml(chars.join(''));
      } catch (error) {
        assert.ok(error instanceof XmlError, `a mutation threw ${String(error)}`);
      }
    }
  });
});
