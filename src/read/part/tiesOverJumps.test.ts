// A tie into a second ending. MusicXML writes one start before the first
// ending and a stop in each ending, and MNX states one tie for each stop.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { score } from '../../../tests/support/musicxml.js'

interface Written {
  step?: string
  voice?: number
  ties?: ('start' | 'stop')[]
  drawn?: boolean
}

function note({ step = 'C', voice = 1, ties = [], drawn = true }: Written = {}): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration>` +
    ties.map((type) => `<tie type="${type}"/>`).join('') +
    `<voice>${String(voice)}</voice><type>whole</type>` +
    (drawn && ties.length > 0
      ? `<notations>${ties.map((type) => `<tied type="${type}"/>`).join('')}</notations>`
      : '') +
    '</note>'
  )
}
const ending = (number: number, body: string, type = 'stop') =>
  `<barline location="left"><ending number="${String(number)}" type="start"/></barline>${body}` +
  `<barline location="right"><ending number="${String(number)}" type="${type}"/></barline>`
const BACK = '<backup><duration>4</duration></backup>'

function convert(...parts: string[][]) {
  const { mnx, warnings } = convertValid(
    score(
      parts
        .map(
          (measures, part) =>
            `<part id="P${String(part + 1)}">` +
            measures
              .map(
                (body, at) =>
                  `<measure number="${String(at + 1)}"><attributes><divisions>1</divisions>` +
                  `</attributes>${body}</measure>`,
              )
              .join('') +
            '</part>',
        )
        .join(''),
    ),
  )
  // Every tie by the measures it joins, counted from one, and its target type.
  const measures = mnx.parts.at(-1)?.measures ?? []
  const notes = measures.flatMap((measure, at) =>
    measure.sequences.flatMap(({ content }) =>
      content.flatMap((item) =>
        (item.type === 'grace' ? item.content : 'notes' in item ? [item] : []).flatMap((event) =>
          (event.notes ?? []).map((one) => ({ one, at: at + 1 })),
        ),
      ),
    ),
  )
  return {
    ties: notes.flatMap(({ one, at }) =>
      (one.ties ?? []).map(({ target, targetType }) => [
        at,
        notes.find((other) => other.one.id === target)?.at,
        targetType,
      ]),
    ),
    lost: warnings.map((w) => [w.code, w.element, w.context.measure]),
  }
}

const START = note({ ties: ['start'] })
const STOP = note({ ties: ['stop'] })

describe('a tie into a later ending', () => {
  test('is stated beside the tie into the first', () => {
    expect(
      convert([START, ending(1, STOP), ending(2, STOP), ending(3, STOP, 'discontinue')]),
    ).toEqual({
      ties: [
        [1, 2, 'nextNote'],
        [1, 3, 'crossJump'],
        [1, 4, 'crossJump'],
      ],
      lost: [],
    })
  })

  test('reports two sides of the start once', () => {
    const twoSides = START.replace(
      '<tied type="start"/>',
      '<tied type="start" orientation="over"/><tied type="continue" orientation="under"/>',
    )
    const { ties, lost } = convert([twoSides, ending(1, STOP), ending(2, STOP)])

    expect(ties).toHaveLength(2)
    expect(lost).toEqual([['unrepresentable:attribute', 'tied', 1]])
  })

  test('is stated where a continue beside a start ends it', () => {
    const continuing = START.replace('<tie type="start"/>', '').replace(
      '<tied type="start"/>',
      '<tied type="start"/><tied type="continue"/>',
    )

    expect(convert([START, ending(1, STOP), ending(2, continuing), STOP])).toEqual({
      ties: [
        [1, 2, 'nextNote'],
        [1, 3, 'crossJump'],
        [3, 4, 'nextNote'],
      ],
      lost: [],
    })
  })

  test('is stated where the first ending ties nothing', () => {
    expect(convert([START, ending(1, note({ step: 'D' })), ending(2, STOP)])).toEqual({
      ties: [[1, 3, 'crossJump']],
      lost: [],
    })
  })

  // Each start has a stop of its own, so the source leaves nothing to a jump.
  test('is not read where the first ending ties into the second', () => {
    expect(convert([START, ending(1, note({ ties: ['stop', 'start'] })), ending(2, STOP)])).toEqual(
      {
        ties: [
          [1, 2, 'nextNote'],
          [2, 3, 'nextNote'],
        ],
        lost: [],
      },
    )
  })

  test('follows an ending whose stop is on the left edge of the next measure', () => {
    const left = '<barline location="left"><ending number="1" type="stop"/></barline>'
    const opens = ending(1, STOP).replace(/<barline location="right">.*$/, '')

    expect(convert([START, opens, left + ending(2, STOP)]).ties).toEqual([
      [1, 2, 'nextNote'],
      [1, 3, 'crossJump'],
    ])
  })

  test('is not the tie of a grace note into the first note of that ending', () => {
    const grace =
      '<note><grace/><pitch><step>C</step><octave>4</octave></pitch><tie type="start"/>' +
      '<voice>1</voice><type>eighth</type><notations><tied type="start"/></notations></note>'

    expect(convert([START, ending(1, STOP), ending(2, grace + STOP)])).toEqual({
      ties: [
        [1, 2, 'nextNote'],
        [3, 3, 'nextNote'],
      ],
      lost: [],
    })
  })

  test('jumps to an ending after one that starts on a right edge', () => {
    const start = '<barline location="right"><ending number="1" type="start"/></barline>'
    const first = ending(1, STOP).replace(/^.*?<\/barline>/, '')

    expect(convert([START + start, first, ending(2, STOP)]).ties).toEqual([
      [1, 2, 'nextNote'],
      [1, 3, 'crossJump'],
    ])
  })

  test('is read where the parts state the endings between them', () => {
    expect(
      convert([note(), note(), ending(2, note())], [START, ending(1, STOP), STOP]).ties,
    ).toEqual([
      [1, 2, 'nextNote'],
      [1, 3, 'crossJump'],
    ])
  })

  test('is a jump where the voice rests through the first ending', () => {
    const rest = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>'

    expect(convert([START, ending(1, rest), ending(2, STOP)])).toEqual({
      ties: [[1, 3, 'crossJump']],
      lost: [],
    })
  })

  test('jumps over a first ending of several measures', () => {
    const opens = ending(1, STOP).replace(/<barline location="right">.*$/, '')
    const closes = ending(1, note()).replace(/^.*?<\/barline>/, '')

    expect(convert([START, opens, closes, ending(2, STOP)])).toEqual({
      ties: [
        [1, 2, 'nextNote'],
        [1, 4, 'crossJump'],
      ],
      lost: [],
    })
  })

  test('is read in a part that does not state the endings itself', () => {
    expect(
      convert([note(), ending(1, note()), ending(2, note())], [START, STOP, STOP]).ties,
    ).toEqual([
      [1, 2, 'nextNote'],
      [1, 3, 'crossJump'],
    ])
  })

  test('starts on the note of its own voice', () => {
    const both = (ties: ('start' | 'stop')[]) => note({ voice: 2, ties }) + BACK + note({ ties })
    const { ties, lost } = convert([
      both(['start']),
      ending(1, both(['stop'])),
      ending(2, both(['stop'])),
    ])

    expect(ties).toEqual([
      [1, 2, 'nextNote'],
      [1, 3, 'crossJump'],
      [1, 2, 'nextNote'],
      [1, 3, 'crossJump'],
    ])
    expect(lost).toEqual([])
  })

  test('starts in another voice where its own has none', () => {
    expect(
      convert([START, ending(1, STOP), ending(2, note({ voice: 2, ties: ['stop'] }))]).ties,
    ).toEqual([
      [1, 2, 'nextNote'],
      [1, 3, 'crossJump'],
    ])
  })

  test('is reported where the source draws neither end', () => {
    const hidden = (type: 'start' | 'stop') => note({ ties: [type], drawn: false })

    expect(
      convert([hidden('start'), ending(1, note({ step: 'D' })), ending(2, hidden('stop'))]),
    ).toEqual({ ties: [], lost: [['unrepresentable:element', 'tie', 1]] })
  })

  test.each([
    [
      'on another pitch',
      [
        note({ step: 'D', ties: ['start'] }),
        ending(1, note({ step: 'D', ties: ['stop'] })),
        ending(2, STOP),
      ],
      3,
    ],
    ['with no ending', [START, STOP, STOP], 3],
    [
      'in an ending that does not follow another',
      [START, ending(1, STOP), note(), ending(2, STOP)],
      4,
    ],
    [
      'where the first note stops before the barline',
      [START + note({ step: 'E' }), ending(1, note()), ending(2, STOP)],
      3,
    ],
    [
      'past the start of the ending',
      [START, ending(1, STOP), ending(2, note({ step: 'E' }) + STOP)],
      3,
    ],
  ])('is reported %s', (_, measures, at) => {
    expect(convert(measures).lost).toContainEqual(['unclosed:spanner', 'tie', at])
  })
})
