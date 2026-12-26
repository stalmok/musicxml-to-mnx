import { describe, expect, test } from 'vitest'
import { MusicXMLError } from '../errors.js'
import { parseXmlRoot } from './parse.js'

describe('parseXmlRoot', () => {
  test('returns the root element', () => {
    const root = parseXmlRoot('<score-partwise version="4.0"></score-partwise>')

    expect(root.name).toBe('score-partwise')
  })

  test('exposes attributes', () => {
    const root = parseXmlRoot('<score-partwise version="4.0"/>')

    expect(root.attributes).toEqual({ version: '4.0' })
  })

  test('exposes element children in document order', () => {
    const root = parseXmlRoot('<part><measure/><measure/><attributes/></part>')

    expect(root.children.map((c) => c.name)).toEqual(['measure', 'measure', 'attributes'])
  })

  test('exposes the text content of a leaf element', () => {
    const root = parseXmlRoot('<pitch><step>C</step></pitch>')

    expect(root.children[0]?.rawText).toBe('C')
  })

  // Readers that want a number or a keyword trim the text. Lyric text keeps
  // its spaces.
  test('keeps text exactly as written, whitespace and all', () => {
    const root = parseXmlRoot('<divisions>\n  24\n</divisions>')

    expect(root.rawText).toBe('\n  24\n')
  })

  test('takes no text from element children', () => {
    const root = parseXmlRoot('<lyric>lead <syllabic>single</syllabic> tail</lyric>')

    expect(root.rawText).toBe('lead  tail')
  })

  test('does not let a document-supplied attribute name inherit from Object', () => {
    const root = parseXmlRoot('<note constructor="x" __proto__="y"/>')

    expect(root.attributes.constructor).toBe('x')
    expect(Object.getPrototypeOf(root.attributes)).toBeNull()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  test('records the source line of each element', () => {
    const root = parseXmlRoot('<part>\n  <measure/>\n\n  <measure/>\n</part>')

    expect(root.line).toBe(1)
    expect(root.children[0]?.line).toBe(2)
    expect(root.children[1]?.line).toBe(4)
  })

  test('records where the start tag of each element begins', () => {
    const source = '<part><!-- a measure --><measure><note/></measure><measure/></part>'
    const root = parseXmlRoot(source)
    const [first, second] = root.children

    expect(root.offset).toBe(0)
    expect(first?.offset).toBe(source.indexOf('<measure>'))
    expect(first?.children[0]?.offset).toBe(source.indexOf('<note/>'))
    expect(second?.offset).toBe(source.indexOf('<measure/>'))
  })

  // Text that would need escaping can be a CDATA section, which the parser
  // reports as its own kind of node.
  test('reads a CDATA section as text', () => {
    const root = parseXmlRoot('<credit-words><![CDATA[Bach & Sons <1750>]]></credit-words>')

    expect(root.rawText).toBe('Bach & Sons <1750>')
  })

  test('joins text written either side of a CDATA section', () => {
    const root = parseXmlRoot('<credit-words>Bach <![CDATA[&]]> Sons</credit-words>')

    expect(root.rawText).toBe('Bach & Sons')
  })

  test('ignores comments and processing instructions', () => {
    const root = parseXmlRoot('<part><!-- a note --><?php ?><measure/></part>')

    expect(root.children.map((c) => c.name)).toEqual(['measure'])
    expect(root.rawText).toBe('')
  })

  test('accepts a document with an XML declaration and a DOCTYPE', () => {
    const root = parseXmlRoot(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" ' +
        '"http://www.musicxml.org/dtds/partwise.dtd">\n' +
        '<score-partwise version="4.0"/>',
    )

    expect(root.name).toBe('score-partwise')
  })

  test('rejects malformed XML with the line it went wrong on', () => {
    let thrown: unknown
    try {
      parseXmlRoot('<part>\n  <measure>\n</part>')
    } catch (e) {
      thrown = e
    }

    expect(thrown).toBeInstanceOf(MusicXMLError)
    expect((thrown as MusicXMLError).line).toBe(3)
  })

  test("drops the parser's own position from the message", () => {
    let thrown: unknown
    try {
      parseXmlRoot('<a>' + '\n'.repeat(10) + '          <b></c></a>')
    } catch (e) {
      thrown = e
    }

    expect((thrown as MusicXMLError).message).toBe('Missing end tag for element b (line 11)')
  })

  test('rejects an empty document', () => {
    expect(() => parseXmlRoot('')).toThrow(MusicXMLError)
  })

  test('keeps the underlying parser error as the cause', () => {
    let thrown: unknown
    try {
      parseXmlRoot('<part>\n  <measure>\n</part>')
    } catch (e) {
      thrown = e
    }

    expect((thrown as MusicXMLError).cause).toBeInstanceOf(Error)
  })
})

// MusicXML files carry a DOCTYPE that points at an external DTD over HTTP, and
// can come from untrusted places. The parser must not resolve external
// entities.
describe('parseXmlRoot resists hostile documents', () => {
  test('does not resolve an external entity referencing a local file', () => {
    const xxe =
      '<!DOCTYPE root [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>\n' + '<root>&xxe;</root>'

    // The parser treats the external entity as undefined and rejects the
    // reference by name. The name in the assertion ties the throw to the
    // entity.
    let thrown: unknown
    try {
      parseXmlRoot(xxe)
    } catch (e) {
      thrown = e
    }

    expect(thrown).toBeInstanceOf(MusicXMLError)
    expect((thrown as Error).message).toMatch(/xxe/)
  })

  test('does not fetch an external entity over the network', () => {
    const ssrf =
      '<!DOCTYPE root [<!ENTITY probe SYSTEM "http://127.0.0.1:1/probe">]>\n' +
      '<root>&probe;</root>'

    // Rejected as an undefined entity and not fetched, as in the file case.
    let thrown: unknown
    try {
      parseXmlRoot(ssrf)
    } catch (e) {
      thrown = e
    }

    expect(thrown).toBeInstanceOf(MusicXMLError)
    expect((thrown as Error).message).toMatch(/probe/)
  })

  test('does not expand nested entities into a memory bomb', () => {
    const billionLaughs =
      '<!DOCTYPE lolz [\n' +
      '<!ENTITY lol "lol">\n' +
      '<!ENTITY lol1 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">\n' +
      '<!ENTITY lol2 "&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;">\n' +
      '<!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">\n' +
      '<!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">\n' +
      ']>\n' +
      '<lolz>&lol4;</lolz>'

    let text: string | undefined
    try {
      text = parseXmlRoot(billionLaughs).rawText
    } catch (e) {
      expect(e).toBeInstanceOf(MusicXMLError)
    }

    expect((text ?? '').length).toBeLessThan(1000)
  })

  test('reads a document nested 256 elements deep', () => {
    const depth = 256
    const deep = '<a>'.repeat(depth) + '</a>'.repeat(depth)

    expect(parseXmlRoot(deep).name).toBe('a')
  })

  test.each([257, 50_000])('rejects a document nested %i elements deep', (depth) => {
    const deep = '<a>\n'.repeat(depth) + '</a>'.repeat(depth)

    expect(() => parseXmlRoot(deep)).toThrow(MusicXMLError)
    expect(() => parseXmlRoot(deep)).toThrow(
      expect.objectContaining({
        message: 'The document is nested more than 256 elements deep (line 257)',
        line: 257,
        path: [],
      }),
    )
  })

  // The first line of the parser's message is its own, and the document is
  // quoted below it.
  test('keeps the parser message for a document whose text reads like the depth limit', () => {
    expect(() => parseXmlRoot('<words>Maximum element depth<a></b></words>')).toThrow(
      'Missing end tag',
    )
  })

  test('still resolves the five entities XML itself defines', () => {
    const root = parseXmlRoot('<credit-words>Bach &amp; Sons &lt;1750&gt;</credit-words>')

    expect(root.rawText).toBe('Bach & Sons <1750>')
  })
})
