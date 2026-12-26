// A staff hidden with <staff-details print-object="no">, as an editor writes it
// for the empty staves of a system. MNX draws a staff by naming it in the
// layout of a system, so a hidden one is left out of that layout.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { score } from '../../../tests/support/musicxml.js'

type LayoutContent = NonNullable<
  ReturnType<typeof convertValid>['mnx']['layouts']
>[number]['content']

const NOTE =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
  '<type>whole</type></note>'
const HALF =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration>' +
  '<type>half</type></note>'
const BREAK = '<print new-system="yes"/>'
const attributes = (body: string) => `<attributes>${body}</attributes>`
const drawn = (value: 'yes' | 'no', staff = '', more = '') =>
  attributes(`<staff-details print-object="${value}"${staff}${more}/>`)
const HIDE = drawn('no')
const SHOW = drawn('yes')
const TIME = attributes(
  '<divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>',
)
const PIANO = attributes('<staves>2</staves>')

/** Converts parts, each a list of measures. The first measure states the time. */
function convert(parts: string[][], partList = '') {
  const { mnx, warnings } = convertValid(
    score(
      (partList && `<part-list>${partList}</part-list>`) +
        parts
          .map(
            (measures, part) =>
              `<part id="P${String(part + 1)}">` +
              measures
                .map((body, index) => {
                  const time = index === 0 ? TIME : ''
                  return `<measure number="${String(index + 1)}">${time}${body}</measure>`
                })
                .join('') +
              '</part>',
          )
          .join(''),
    ),
  )
  const staves = (content: LayoutContent): string[] =>
    content.flatMap((item) =>
      item.type === 'group'
        ? staves(item.content)
        : item.sources.map(({ part, staff }) => (staff ? `${part}/${String(staff)}` : part)),
    )
  const layouts = new Map(mnx.layouts?.map(({ id, content }) => [id, staves(content)]))
  const [rendering] = mnx.scores ?? []
  return {
    mnx,
    whole: layouts.get(rendering?.layout),
    /** The staves each system draws, by the layout it names or the score's. */
    systems: rendering?.pages?.flatMap((page) =>
      page.systems.map(({ layout }) => layouts.get(layout ?? rendering.layout)),
    ),
    lost: warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure]),
    messages: warnings.map(({ message }) => message),
  }
}

describe('a staff hidden through whole systems', () => {
  test('is left out of the layout of each', () => {
    const { mnx, systems, whole, lost } = convert([
      [NOTE, BREAK + NOTE, NOTE, BREAK + NOTE],
      [NOTE, HIDE + NOTE, NOTE, SHOW + NOTE],
    ])

    expect(whole).toEqual(['P1', 'P2'])
    expect(systems).toEqual([['P1', 'P2'], ['P1'], ['P1', 'P2']])
    expect(mnx.scores?.[0]?.pages?.[0]?.systems).toEqual([
      { measure: 'm1' },
      { measure: 'm2', layout: 'layout2' },
      { measure: 'm4' },
    ])
    expect(lost).toEqual([])
  })

  test('is hidden until a later measure shows it, however often it is restated', () => {
    const { systems, lost } = convert([
      [NOTE, BREAK + NOTE, BREAK + NOTE],
      [HIDE + NOTE, HIDE + NOTE, NOTE],
    ])

    expect(systems).toEqual([['P1'], ['P1'], ['P1']])
    expect(lost).toEqual([])
  })

  test('shares one layout between the systems that hide the same staves', () => {
    const { mnx } = convert([
      [NOTE, BREAK + NOTE, BREAK + NOTE, BREAK + NOTE],
      [HIDE + NOTE, SHOW + NOTE, HIDE + NOTE, NOTE],
      [NOTE, NOTE, NOTE, HIDE + NOTE],
    ])

    expect(mnx.layouts?.map(({ id }) => id)).toEqual(['layout1', 'layout2', 'layout3'])
    expect(mnx.scores?.[0]?.pages?.[0]?.systems.map(({ layout }) => layout)).toEqual([
      'layout2',
      undefined,
      'layout2',
      'layout3',
    ])
  })

  test('is one of the staves of its part', () => {
    const { mnx, systems, lost } = convert([
      [NOTE, BREAK + NOTE],
      [PIANO + NOTE, drawn('no', ' number="2"') + NOTE],
    ])

    expect(systems).toEqual([
      ['P1', 'P2/1', 'P2/2'],
      ['P1', 'P2/1'],
    ])
    expect(mnx.layouts?.[1]?.content[1]).toMatchObject({ type: 'group', symbol: 'brace' })
    expect(lost).toEqual([])
  })

  test('takes the group around it along where it is the last one in it', () => {
    const group = (symbol: string) =>
      `<score-part id="P1"/><part-group type="start"><group-symbol>${symbol}</group-symbol>` +
      '</part-group><score-part id="P2"/><part-group type="stop"/>'
    const hidden = [
      [NOTE, BREAK + NOTE],
      [PIANO + NOTE, drawn('no', ' number="1"') + drawn('no', ' number="2"') + NOTE],
    ]
    for (const symbol of ['bracket', 'brace']) {
      expect(convert(hidden, group(symbol)).mnx.layouts?.[1]?.content).toEqual([
        { type: 'staff', sources: [{ part: 'P1' }] },
      ])
    }
  })

  test('is left out of the score’s layout where the source states no systems', () => {
    const { mnx, whole, lost } = convert([
      [NOTE, NOTE],
      [HIDE + NOTE, NOTE],
    ])

    expect(whole).toEqual(['P1'])
    expect(mnx.layouts).toHaveLength(1)
    expect(mnx.scores?.[0]).not.toHaveProperty('pages')
    expect(lost).toEqual([])
  })

  // An editor can write the change at the end of the measure before the break.
  test('is hidden from the next measure where the change ends a measure', () => {
    const { systems, lost } = convert([
      [NOTE, BREAK + NOTE, BREAK + NOTE],
      [NOTE + HIDE, NOTE + SHOW, NOTE],
    ])

    expect(systems).toEqual([['P1', 'P2'], ['P1'], ['P1', 'P2']])
    expect(lost).toEqual([])
  })

  test('reports the space it leaves open', () => {
    const { whole, lost } = convert([[NOTE], [drawn('no', '', ' print-spacing="yes"') + NOTE]])

    expect(whole).toEqual(['P1'])
    expect(lost).toEqual([['unrepresentable:attribute', 'staff-details', 'print-spacing', 1]])
  })

  test('keeps no space open where the staff is drawn', () => {
    const { lost } = convert([[NOTE], [drawn('yes', '', ' print-spacing="yes"') + NOTE]])

    expect(lost).toEqual([])
  })

  test('stays hidden where <staff-details> states something else', () => {
    const lines = attributes('<staff-details><staff-lines>5</staff-lines></staff-details>')
    const { whole, lost } = convert([
      [NOTE, NOTE],
      [HIDE + NOTE, lines + NOTE],
    ])

    expect(whole).toEqual(['P1'])
    expect(lost).toEqual([])
  })

  test('leaves each system the layout of the staves it hides', () => {
    const { systems } = convert([
      [NOTE, BREAK + NOTE],
      [HIDE + NOTE, SHOW + NOTE],
      [NOTE, HIDE + NOTE],
    ])

    expect(systems).toEqual([
      ['P1', 'P3'],
      ['P1', 'P2'],
    ])
  })

  test('is not read from a staff the part does not have', () => {
    const { mnx, lost } = convert([[NOTE], [drawn('no', ' number="3"') + NOTE]])

    expect(mnx.layouts).toBeUndefined()
    expect(lost).toEqual([])
  })
})

describe('a staff hidden through part of a system', () => {
  const partial = 'unrepresentable:hidden-staff'

  test.each([
    ['from its second measure', [NOTE, HIDE + NOTE, NOTE], 2],
    ['up to its second measure', [HIDE + NOTE, SHOW + NOTE, NOTE], 1],
    ['from the middle of a measure', [NOTE, HALF + HIDE + HALF, NOTE], 2],
    ['up to the middle of a measure', [HIDE + NOTE, NOTE, HALF + SHOW + HALF], 1],
  ])('is drawn, and reported once: %s', (_what, measures, at) => {
    const { mnx, lost } = convert([[NOTE, NOTE, NOTE], measures])

    expect(mnx.layouts).toBeUndefined()
    expect(lost).toEqual([[partial, 'staff-details', undefined, at]])
  })

  // The change stands partway through the measure beside the system.
  test.each([
    ['before', [HALF + HIDE + HALF, NOTE, SHOW + NOTE], 1],
    ['after', [NOTE, HIDE + NOTE, HALF + SHOW + HALF], 2],
  ])('is reported where it is hidden in the measure %s a whole system', (_what, measures, at) => {
    const { systems, lost } = convert([[NOTE, BREAK + NOTE, BREAK + NOTE], measures])

    expect(systems).toEqual([['P1', 'P2'], ['P1'], ['P1', 'P2']])
    expect(lost).toEqual([[partial, 'staff-details', undefined, at]])
  })

  test('loses nothing where it is shown again at the same point', () => {
    const { lost } = convert([
      [NOTE, NOTE, NOTE],
      [NOTE, HIDE + SHOW + NOTE, NOTE],
    ])

    expect(lost).toEqual([])
  })

  test('is still left out of the systems it is hidden through', () => {
    const { systems, lost } = convert([
      [NOTE, NOTE, BREAK + NOTE, BREAK + NOTE, NOTE],
      [NOTE, HIDE + NOTE, NOTE, NOTE, SHOW + NOTE],
    ])

    expect(systems).toEqual([['P1', 'P2'], ['P1'], ['P1', 'P2']])
    expect(lost).toEqual([[partial, 'staff-details', undefined, 2]])
  })
})

describe('a staff the part drops partway', () => {
  const partial = 'unrepresentable:hidden-staff'
  const staves = (count: number) => attributes(`<staves>${String(count)}</staves>`)
  const [ONE, TWO, THREE] = [staves(1), staves(2), staves(3)]

  test('is left out of the systems it is dropped through', () => {
    const { mnx, systems, lost } = convert([
      [NOTE, BREAK + NOTE, BREAK + NOTE],
      [TWO + NOTE, ONE + NOTE, TWO + NOTE],
    ])

    expect(systems).toEqual([
      ['P1', 'P2/1', 'P2/2'],
      ['P1', 'P2/1'],
      ['P1', 'P2/1', 'P2/2'],
    ])
    expect(mnx.parts[1]?.staves).toBe(2)
    expect(lost).toEqual([])
  })

  test('is every staff past the count', () => {
    const { systems, lost } = convert([[THREE + NOTE, BREAK + ONE + NOTE, BREAK + TWO + NOTE]])

    expect(systems).toEqual([['P1/1', 'P1/2', 'P1/3'], ['P1/1'], ['P1/1', 'P1/2']])
    expect(lost).toEqual([])
  })

  test('is not one the part has not had yet', () => {
    const { mnx, systems, lost } = convert([[NOTE, BREAK + TWO + NOTE]])

    expect(systems).toEqual([
      ['P1/1', 'P1/2'],
      ['P1/1', 'P1/2'],
    ])
    expect(mnx.layouts).toHaveLength(1)
    expect(lost).toEqual([])
  })

  test.each([
    ['from the second measure of a system', [TWO + NOTE, ONE + NOTE], 2],
    ['partway through a measure', [TWO + HALF + ONE + HALF, NOTE], 1],
  ])('is drawn, and reported once: %s', (_what, measures, at) => {
    const { mnx, whole, lost, messages } = convert([[NOTE, NOTE], measures])

    expect(whole).toEqual(['P1', 'P2/1', 'P2/2'])
    expect(mnx.layouts).toHaveLength(1)
    expect(lost).toEqual([[partial, 'staves', undefined, at]])
    expect(messages).toEqual([
      'The part drops a staff through part of a system, and MNX draws a staff through a whole ' +
        'system or not at all. The staff is drawn there.',
    ])
  })

  test('is reported once where one <staves> drops several', () => {
    const { lost } = convert([[THREE + NOTE, ONE + NOTE]])

    expect(lost).toEqual([[partial, 'staves', undefined, 2]])
  })

  test('stays out until the source both adds it back and shows it', () => {
    const hide = drawn('no', ' number="2"')
    const { systems, lost } = convert([
      [
        TWO + NOTE,
        BREAK + hide + NOTE,
        BREAK + ONE + NOTE,
        BREAK + TWO + NOTE,
        BREAK + drawn('yes', ' number="2"') + NOTE,
      ],
    ])

    const both = ['P1/1', 'P1/2']
    expect(systems).toEqual([both, ['P1/1'], ['P1/1'], ['P1/1'], both])
    expect(lost).toEqual([])
  })

  test('is drawn, and reported, where the part changes instrument', () => {
    const transpose = attributes(
      '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>',
    )
    const { mnx, lost, messages } = convert([[TWO + NOTE, BREAK + ONE + transpose + NOTE]])

    expect(mnx.performers).toHaveLength(1)
    expect(lost).toEqual([['unsupported:element', 'staves', undefined, 2]])
    expect(messages).toEqual([
      'Leaving out a staff the part drops is not converted yet where the part changes ' +
        'instrument or the system has no other staff. The staff is drawn empty.',
    ])
  })
})

test('a system that hides every staff is drawn, and each hiding reported', () => {
  const { systems, lost } = convert([
    [NOTE, BREAK + HIDE + NOTE],
    [NOTE, HIDE + NOTE],
  ])

  expect(systems).toEqual([undefined, undefined])
  expect(lost).toEqual([
    ['unsupported:element', 'staff-details', undefined, 2],
    ['unsupported:element', 'staff-details', undefined, 2],
  ])
})

test('a staff that two instruments share is drawn, and the hiding reported', () => {
  const setUp = (id: string, name: string) =>
    `<score-instrument id="${id}"><instrument-name>${name}</instrument-name></score-instrument>`
  const play = (id: string) => NOTE.replace('<type>', `<instrument id="${id}"/><type>`)
  const { mnx, lost } = convert(
    [
      [HIDE + play('A'), play('B')],
      [NOTE, NOTE],
    ],
    `<score-part id="P1">${setUp('A', 'Flute')}${setUp('B', 'Oboe')}</score-part>` +
      '<score-part id="P2"/>',
  )

  expect(mnx.performers).toHaveLength(1)
  expect(lost).toEqual([['unsupported:element', 'staff-details', undefined, 1]])
})

test('a staff that two instruments share has an id of its own in each layout', () => {
  const setUp = (id: string, name: string) =>
    `<score-instrument id="${id}"><instrument-name>${name}</instrument-name></score-instrument>`
  const play = (id: string) => NOTE.replace('<type>', `<instrument id="${id}"/><type>`)
  const { mnx, systems, lost } = convert(
    [
      [play('A'), BREAK + play('B')],
      [NOTE, HIDE + NOTE],
    ],
    `<score-part id="P1">${setUp('A', 'Flute')}${setUp('B', 'Oboe')}</score-part>` +
      '<score-part id="P2"/>',
  )

  expect(systems).toEqual([['P1', 'P2'], ['P1']])
  const ids = mnx.layouts?.map(({ content: [staff] }) => staff?.type === 'staff' && staff.id)
  expect(ids).toEqual(['layoutstaff1', 'layoutstaff2'])
  const [, second] = mnx.scores?.[0]?.pages?.[0]?.systems ?? []
  expect(second?.staffChanges?.map(({ staff }) => staff)).toEqual(['layoutstaff2'])
  expect(lost).toEqual([])
})
