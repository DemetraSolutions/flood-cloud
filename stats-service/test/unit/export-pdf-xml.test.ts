import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type XmlElement, MAX_XML_DEPTH, MAX_XML_ELEMENTS, MAX_XML_LENGTH, XmlParseError, parseXml } from '../../src/export/pdf/xml.ts';

describe('parseXml', () => {
  it('reads elements, attributes, text, CDATA, comments and the declaration', () => {
    const root = parseXml(
      `<?xml version="1.0"?>\n<!-- c --><svg a="1" b='two' xml:space="preserve"><g/><text x = "3" >Hi &amp; &lt;&#65;&#x42;&gt; &quot;&apos;</text><![CDATA[<raw & >]]></svg>\n`,
    );
    assert.equal(root.tag, 'svg');
    assert.equal(root.attrs['a'], '1');
    assert.equal(root.attrs['b'], 'two');
    assert.equal(root.attrs['xml:space'], 'preserve');
    const [group, text, cdata] = root.children;
    const element = (node: unknown): XmlElement => node as XmlElement;
    assert.equal(element(group).tag, 'g');
    assert.deepEqual(element(group).children, []);
    assert.deepEqual(element(text).children, [`Hi & <AB> "'`]);
    assert.equal(cdata, '<raw & >');
  });

  it('accepts whitespace outside the root and text that ends the input inside it as an error', () => {
    assert.equal(parseXml('  <a/>  ').tag, 'a');
    assert.throws(() => parseXml('<a>text'), XmlParseError);
  });

  it('keeps attribute names that are special in an object safely', () => {
    const root = parseXml('<a __proto__="x" constructor="y"/>');
    assert.equal(Object.getPrototypeOf(root.attrs), null);
    assert.equal(root.attrs['constructor'], 'y');
  });

  it('refuses what is malformed, with a clear error', () => {
    const bad: string[] = [
      '',
      '<!-- only -->',
      '<a><!-- open',
      '<a><![CDATA[ open',
      '<a><? open',
      '<!DOCTYPE a><a/>',
      '<a></b>',
      '</a>',
      '<a></a x>',
      '<a></a',
      '< a/>',
      '<a x/>',
      '<a x=1/>',
      '<a x="1/>',
      '<a x="1" x="2"/>',
      '<a ?/>',
      '<a /',
      '<a ',
      '<a>&nope;</a>',
      '<a>&#0;</a>',
      '<a>&#xD800;</a>',
      '<a>&#1114112;</a>',
      '<a>a & b</a>',
      'text<a/>',
      '<a/>text',
      '<a/><b/>',
      '<a>',
      '<a x="&bad;"/>',
    ];
    for (const source of bad) {
      assert.throws(() => parseXml(source), XmlParseError, source);
    }
    assert.throws(() => parseXml('<a x=1/>'), /Malformed XML: attribute x is not quoted/);
  });

  it('is bounded in size, number of elements and depth', () => {
    assert.throws(() => parseXml(' '.repeat(MAX_XML_LENGTH + 1)), /too large/);
    assert.throws(() => parseXml(`<a>${'<b/>'.repeat(MAX_XML_ELEMENTS)}</a>`), /too many elements/);
    assert.equal(parseXml(`${'<a>'.repeat(MAX_XML_DEPTH)}${'</a>'.repeat(MAX_XML_DEPTH)}`).tag, 'a');
    assert.throws(() => parseXml(`${'<a>'.repeat(MAX_XML_DEPTH + 1)}${'</a>'.repeat(MAX_XML_DEPTH + 1)}`), /too deep/);
  });

  it('names the error class', () => {
    assert.equal(new XmlParseError('x').name, 'XmlParseError');
  });
});
