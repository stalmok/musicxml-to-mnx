// A part whose name changes partway, as <print> states it with a
// <part-name-display> or a <part-abbreviation-display>. The name is drawn from
// the next system on. MNX labels a staff in the layout of a system.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { score } from '../../../tests/support/musicxml.js'

const NOTE =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
  '<type>whole</type></note>'
const BREAK = '<print new-system="yes"/>'
const PIANO = '<attributes><staves>2</staves></attributes>'
const text = (body: string) => `<display-text>${body}</display-text>`
const name = (body: string, attributes = '') =>
  `<part-name-display${attributes}>${body && text(body)}</part-name-display>`
const short = (body: string, attributes = '') =>
  `<part-abbreviation-display${attributes}>${body && text(body)}</part-abbreviation-display>`
const print = (body: string, attributes = '') => `<print${attributes}>${body}</print>`
const SYSTEM = ' new-system="yes"'
const FLUTE =
  '<score-part id="P1"><part-name>Flute</part-name>' +
  '<part-abbreviation>Fl.</part-abbreviation></score-part>'

type Layouts = NonNullable<ReturnType<typeof convertValid>['mnx']['layouts']>
type Content = Layouts[number]['content']

function convert(partList: string, ...parts: string[][]) {
  const { mnx, warnings } = convertValid(
    score(
      `<part-list>${partList}</part-list>` +
        parts
          .map(
            (measures, part) =>
              `<part id="P${String(part + 1)}">` +
              measures
                .map(
                  (body, index) =>
                    `<measure number="${String(index + 1)}">` +
                    (index === 0 ? '<attributes><divisions>1</divisions></attributes>' : '') +
                    `${body}${NOTE}</measure>`,
                )
                .join('') +
              '</part>',
          )
          .join(''),
    ),
  )
  const labels = (content: Content | undefined): unknown[] =>
    (content ?? []).map(({ label, labelRef }) => label ?? labelRef?.ref)
  const layouts = new Map(mnx.layouts?.map(({ id, content }) => [id, content]))
  const [rendering] = mnx.scores ?? []
  return {
    mnx,
    layouts,
    /** What labels the staves of each system, or of the score where it states none. */
    systems: (rendering?.pages?.flatMap(({ systems }) => systems) ?? [{ layout: undefined }]).map(
      ({ layout }) => labels(layouts.get(layout ?? rendering?.layout)),
    ),
    lost: warnings.map((w) => [w.code, w.element, w.context.measure]),
    messages: warnings.map(({ message }) => message),
  }
}

describe('a name that changes at a system', () => {
  test('labels the staff from that system on, in its short form', () => {
    const { mnx, systems, lost } = convert(FLUTE, [
      '',
      print(name('Piccolo') + short('Picc.'), SYSTEM),
      BREAK,
    ])

    expect(systems).toEqual([['auto'], ['Picc.'], ['Picc.']])
    expect(mnx.layouts).toHaveLength(2)
    expect(mnx.parts[0]).toMatchObject({ name: 'Flute', shortName: 'Fl.' })
    expect(lost).toEqual([['unrepresentable:element', 'part-name-display', 2]])
  })

  test('labels the staff in full where the part has no short name', () => {
    const { systems, lost } = convert(
      '<score-part id="P1"><part-name>Flute</part-name></score-part>',
      ['', print(name('Piccolo'), SYSTEM)],
    )

    expect(systems).toEqual([['name'], ['Piccolo']])
    expect(lost).toEqual([])
  })

  test('keeps the short name where only the full name changes', () => {
    const { mnx, lost } = convert(FLUTE, ['', print(name('Piccolo'), SYSTEM)])

    expect(mnx.layouts).toBeUndefined()
    expect(lost).toEqual([['unrepresentable:element', 'part-name-display', 2]])
  })

  test('waits for the next system, and gives way to the change after it', () => {
    const { systems, lost } = convert(FLUTE, [
      '',
      print(short('Picc.')),
      BREAK,
      print(short('Fl.')),
      BREAK,
    ])

    expect(systems).toEqual([['auto'], ['Picc.'], ['auto']])
    expect(lost).toEqual([])
  })

  test('labels the first system in full', () => {
    const { systems, lost } = convert(FLUTE, [print(name('Piccolo') + short('Picc.')), BREAK])

    expect(systems).toEqual([['Piccolo'], ['Picc.']])
    expect(lost).toEqual([])
  })

  test('labels the one system of a score that states none', () => {
    const { mnx, systems, lost } = convert(FLUTE, [print(name('Piccolo')), ''])

    expect(systems).toEqual([['Piccolo']])
    expect(mnx.layouts).toHaveLength(1)
    expect(mnx.scores?.[0]).not.toHaveProperty('pages')
    expect(lost).toEqual([])
  })

  test('labels the brace of a part with two staves', () => {
    const { layouts, systems, lost } = convert(FLUTE, [PIANO, print(short('Hrp.'), SYSTEM)])

    expect(systems).toEqual([['auto'], ['Hrp.']])
    expect(layouts.get('layout2')).toMatchObject([
      { type: 'group', symbol: 'brace', label: 'Hrp.', content: [{}, {}] },
    ])
    expect(layouts.get('layout2')?.[0]).not.toHaveProperty('labelRef')
    expect(lost).toEqual([])
  })

  test('replaces the name of a brace drawn around the part alone', () => {
    const { systems, lost } = convert(
      '<part-group type="start"><group-name>Keys</group-name><group-symbol>brace</group-symbol>' +
        `</part-group>${FLUTE}<part-group type="stop"/>`,
      [PIANO, print(short('Hrp.'), SYSTEM)],
    )

    expect(systems).toEqual([['Keys'], ['Hrp.']])
    expect(lost).toEqual([])
  })

  test('changes the label of its own part only', () => {
    const { systems, lost } = convert(
      `${FLUTE}<score-part id="P2"><part-name>Oboe</part-name></score-part>`,
      ['', BREAK],
      ['', print(name('Horn'))],
    )

    expect(systems).toEqual([
      ['auto', 'name'],
      ['auto', 'Horn'],
    ])
    expect(lost).toEqual([])
  })

  test.each([
    ['hidden', short('Picc.', ' print-object="no"')],
    ['blank', short(' ')],
    ['empty', short('')],
  ])('leaves the staff without a label where it is %s', (_, change) => {
    const { layouts, systems, lost } = convert(FLUTE, ['', print(change, SYSTEM)])

    expect(systems).toEqual([['auto'], [undefined]])
    expect(layouts.get('layout2')).toEqual([{ type: 'staff', sources: [{ part: 'P1' }] }])
    expect(lost).toEqual([])
  })

  test.each([
    ['before', print(short('Picc.'), SYSTEM), BREAK, 'no'],
    ['after', BREAK, print(short('Picc.'), SYSTEM), 'yes'],
  ])('takes a layout in the order of the systems, %s a staff is hidden', (_, second, third, on) => {
    const hide = (print: string) =>
      `<attributes><staff-details print-object="${print}"/></attributes>`
    const { mnx } = convert(
      `${FLUTE}<score-part id="P2"><part-name>Oboe</part-name></score-part>`,
      ['', second, third],
      ['', on === 'no' ? '' : hide('no'), on === 'no' ? hide('no') : hide('yes')],
    )
    const systems = mnx.scores?.[0]?.pages?.flatMap((page) => page.systems)

    expect(systems?.map(({ layout }) => layout)).toEqual([undefined, 'layout2', 'layout3'])
  })

  test('stands beside a staff the system hides', () => {
    const { systems } = convert(
      `${FLUTE}<score-part id="P2"><part-name>Oboe</part-name></score-part>`,
      ['', print(short('Picc.'), SYSTEM), BREAK],
      [
        '',
        '<attributes><staff-details print-object="no"/></attributes>',
        '<attributes><staff-details print-object="yes"/></attributes>',
      ],
    )

    expect(systems).toEqual([['auto', 'name'], ['Picc.'], ['Picc.', 'name']])
  })

  test('labels the staff that two instruments share', () => {
    const setUp = (id: string) =>
      `<score-instrument id="${id}"><instrument-name>${id}</instrument-name></score-instrument>`
    const { mnx, warnings } = convertValid(
      score(
        `<part-list><score-part id="P1"><part-name>Flute</part-name>${setUp('A')}${setUp('B')}` +
          '</score-part></part-list><part id="P1">' +
          ['A', 'B']
            .map(
              (id, index) =>
                `<measure number="${String(index + 1)}">` +
                (index === 0
                  ? '<attributes><divisions>1</divisions></attributes>'
                  : print(name('Piccolo'), SYSTEM)) +
                `${NOTE.replace('<type>', `<instrument id="${id}"/><type>`)}</measure>`,
            )
            .join('') +
          '</part>',
      ),
    )

    expect(mnx.performers).toHaveLength(1)
    expect(mnx.layouts?.map(({ content }) => content[0]?.label)).toEqual([undefined, 'Piccolo'])
    expect(warnings).toEqual([])
  })
})

describe('a name that no system draws', () => {
  const NOT_DRAWN =
    'names the part from the next system on. No system of the source draws this name, and MNX ' +
    'labels a staff by system, so the name is not converted.'

  test('is reported where the source states no system after it', () => {
    const { mnx, lost, messages } = convert(FLUTE, ['', print(name('Piccolo') + short('Picc.'))])

    expect(mnx.layouts).toBeUndefined()
    expect(lost).toEqual([
      ['unrepresentable:element', 'part-name-display', 2],
      ['unrepresentable:element', 'part-abbreviation-display', 2],
    ])
    expect(messages).toEqual([
      `A <part-name-display> in a <print> ${NOT_DRAWN}`,
      `A <part-abbreviation-display> in a <print> ${NOT_DRAWN}`,
    ])
  })

  test('is reported where another change replaces it before the next system', () => {
    const { systems, lost } = convert(FLUTE, [
      '',
      print(short('Picc.')),
      print(short('Ob.')),
      BREAK,
    ])

    expect(systems).toEqual([['auto'], ['Ob.']])
    expect(lost).toEqual([['unrepresentable:element', 'part-abbreviation-display', 2]])
  })
})

// An editor writes a long name on two lines, and can restate it at any system.
test('a name restated is no change', () => {
  const { mnx, lost } = convert(FLUTE, [
    print(name('Flu\nte') + short('Fl.')),
    print(short(' Fl. '), SYSTEM),
  ])

  expect(mnx.layouts).toBeUndefined()
  expect(lost).toEqual([])
})

test('an accidental with no character is reported, and the rest of the name kept', () => {
  const { systems, lost } = convert(FLUTE, [
    '',
    print(
      `<part-abbreviation-display>${text('Cl.')}<accidental-text>slash-flat</accidental-text>` +
        '</part-abbreviation-display>',
      SYSTEM,
    ),
  ])

  expect(systems).toEqual([['auto'], ['Cl.']])
  expect(lost.map(([, element]) => element)).toEqual(['accidental-text'])
})
