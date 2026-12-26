// Which span a stop closes where nothing is open on its own staff.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'

/**
 * An end of a span: its staff, its type, where it is, in quarters from the start of
 * the score, and its number, which is 1 where it is left out. Staff 0 stands for an
 * end that names no staff.
 */
type End = readonly [staff: number, type: 'start' | 'stop', at: number, number?: number]

const HAIRPIN = { start: '<wedge type="crescendo"/>', stop: '<wedge type="stop"/>' }
const SHIFT = {
  start: '<octave-shift type="down" size="8"/>',
  stop: '<octave-shift type="stop" size="8"/>',
}
const KINDS = [
  ['a hairpin', HAIRPIN],
  ['an octave shift', SHIFT],
] as const

/** Writes the ends in measures of four quarters, each at its place on a staff full of quarters. */
function scoreOf(kind: typeof HAIRPIN, ends: readonly End[], staves: number): string {
  const measures = Math.floor(Math.max(...ends.map(([, , at]) => at)) / 4) + 1
  const move = (name: string, by: number) =>
    by === 0 ? '' : `<${name}><duration>${String(by)}</duration></${name}>`
  const bodies = Array.from({ length: measures }, (_, measure) => {
    const notes = Array.from({ length: staves }, (_, index) => {
      const staff = String(index + 1)
      const quarter =
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>' +
        `<voice>${staff}</voice><type>quarter</type><staff>${staff}</staff></note>`
      return quarter.repeat(4) + move('backup', 4)
    }).join('')
    const marks = ends
      .filter(([, , at]) => Math.floor(at / 4) === measure)
      .map(
        ([staff, type, at, number = 1]) =>
          move('forward', at % 4) +
          '<direction><direction-type>' +
          kind[type].replace('/>', ` number="${String(number)}"/>`) +
          '</direction-type>' +
          (staff === 0 ? '' : `<staff>${String(staff)}</staff>`) +
          '</direction>' +
          move('backup', at % 4),
      )
      .join('')
    const attributes =
      measure === 0
        ? `<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type>` +
          `</time><staves>${String(staves)}</staves></attributes>`
        : ''
    return `<measure number="${String(measure + 1)}">${attributes}${notes}${marks}</measure>`
  })
  return (
    '<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part>' +
    `</part-list><part id="P1">${bodies.join('')}</part></score-partwise>`
  )
}

/**
 * The spans of a score, each as its staff, where it starts and where it ends. A
 * shift ends on the last quarter before its stop, so its end is that of the quarter.
 */
function spansOf(kind: typeof HAIRPIN, ends: readonly End[], staves = 2) {
  const { mnx, warnings } = convertValid(scoreOf(kind, ends, staves))
  const measures = mnx.parts[0]?.measures ?? []
  const quarters = ({ fraction: [num, den] }: { fraction: readonly [number, number] }) =>
    (4 * num) / den
  const spans = measures.flatMap(({ dynamics = [], ottavas = [] }, index) =>
    [...dynamics, ...ottavas].map((span) => {
      if (!('end' in span) || !span.position) throw new Error('Expected a span.')
      const measure = Number(String(span.end.measure).slice(1)) - 1
      const end = measure * 4 + quarters(span.end.position) + (kind === SHIFT ? 1 : 0)
      return [span.staff, index * 4 + quarters(span.position), end]
    }),
  )
  return {
    spans: spans.sort((a, b) => Number(a[1]) - Number(b[1]) || Number(a[0]) - Number(b[0])),
    lost: warnings.map((w) => w.code),
  }
}

const LOST = 'unclosed:spanner'

describe.each(KINDS)('a stop with nothing open on its staff, for %s', (_, kind) => {
  test('leaves a span of another staff to the stop of its own', () => {
    expect(
      spansOf(kind, [
        [1, 'start', 0],
        [2, 'start', 1],
        [2, 'stop', 2],
        [2, 'stop', 3],
        [1, 'stop', 5],
      ]),
    ).toEqual({
      spans: [
        [1, 0, 5],
        [2, 1, 2],
      ],
      lost: [LOST],
    })
  })

  test('leaves a span of another staff to its own stop at the same point', () => {
    expect(
      spansOf(kind, [
        [1, 'start', 0],
        [2, 'stop', 3],
        [1, 'stop', 3],
      ]),
    ).toEqual({ spans: [[1, 0, 3]], lost: [LOST] })
  })

  test('ends a span of another staff that has no stop of its own', () => {
    expect(
      spansOf(kind, [
        [2, 'start', 0],
        [1, 'stop', 3],
      ]),
    ).toEqual({ spans: [[2, 0, 3]], lost: [] })
  })

  test('ends one beside a span of its own staff that stops at the same point', () => {
    expect(
      spansOf(kind, [
        [1, 'start', 0],
        [2, 'start', 1],
        [1, 'stop', 3],
        [1, 'stop', 3],
      ]),
    ).toEqual({
      spans: [
        [1, 0, 3],
        [2, 1, 3],
      ],
      lost: [],
    })
  })

  test('ends one whose staff has the stop of a later span of no length', () => {
    const { spans } = spansOf(kind, [
      [2, 'start', 0],
      [1, 'stop', 3],
      [2, 'stop', 5],
      [2, 'start', 5],
    ])

    expect(spans).toEqual([[2, 0, 3]])
  })

  test('leaves a span to its own stop where the next one starts there', () => {
    expect(
      spansOf(kind, [
        [2, 'start', 0],
        [1, 'stop', 3],
        [2, 'stop', 5],
        [2, 'start', 5],
        [2, 'stop', 7],
      ]),
    ).toEqual({
      spans: [
        [2, 0, 5],
        [2, 5, 7],
      ],
      lost: [LOST],
    })
  })

  test('leaves a span to its own stop in the next measure, late in the score', () => {
    expect(
      spansOf(kind, [
        [2, 'start', 8],
        [1, 'stop', 11],
        [2, 'stop', 13],
      ]),
    ).toEqual({ spans: [[2, 8, 13]], lost: [LOST] })
  })

  test('leaves a span to its own stop before later starts that nothing ends', () => {
    expect(
      spansOf(kind, [
        [2, 'start', 0],
        [1, 'stop', 3],
        [2, 'stop', 5],
        [1, 'start', 6],
        [1, 'start', 7],
      ]),
    ).toEqual({ spans: [[2, 0, 5]], lost: [LOST, LOST, LOST] })
  })

  test('leaves a span to its own stop past a start of another number that nothing ends', () => {
    expect(
      spansOf(kind, [
        [2, 'start', 0],
        [1, 'stop', 1],
        [1, 'start', 2, 2],
        [2, 'stop', 3],
      ]),
    ).toEqual({ spans: [[2, 0, 3]], lost: [LOST, LOST] })
  })

  // A span that names no staff is on every staff, so the stop can be its own.
  test('ends a span that names no staff', () => {
    expect(
      spansOf(kind, [
        [0, 'start', 0],
        [1, 'stop', 3],
        [0, 'stop', 5],
      ]),
    ).toEqual({ spans: [[undefined, 0, 3]], lost: [LOST] })
  })

  test('ends one whose staff has only a stray stop far later', () => {
    expect(
      spansOf(kind, [
        [2, 'start', 0],
        [1, 'stop', 3],
        [2, 'stop', 8],
      ]),
    ).toEqual({ spans: [[2, 0, 3]], lost: [LOST] })
  })

  test('ends the earlier of two on one staff, where the later one has the stop', () => {
    expect(
      spansOf(kind, [
        [2, 'start', 0],
        [2, 'start', 1],
        [1, 'stop', 3],
        [2, 'stop', 5],
      ]),
    ).toEqual({
      spans: [
        [2, 0, 3],
        [2, 1, 5],
      ],
      lost: [],
    })
  })

  test('ends the one of three staves that has no stop of its own', () => {
    const ends = (open: number, closed: number): End[] => [
      [open, 'start', 0],
      [closed, 'start', 1],
      [1, 'stop', 3],
      [closed, 'stop', 5],
    ]

    expect(spansOf(kind, ends(2, 3), 3)).toEqual({
      spans: [
        [2, 0, 3],
        [3, 1, 5],
      ],
      lost: [],
    })
    expect(spansOf(kind, ends(3, 2), 3)).toEqual({
      spans: [
        [3, 0, 3],
        [2, 1, 5],
      ],
      lost: [],
    })
  })

  test('leaves the spans of two other staves to their own stops', () => {
    expect(
      spansOf(
        kind,
        [
          [2, 'start', 0],
          [3, 'start', 1],
          [1, 'stop', 3],
          [3, 'stop', 5],
          [2, 'stop', 6],
        ],
        3,
      ),
    ).toEqual({
      spans: [
        [2, 0, 6],
        [3, 1, 5],
      ],
      lost: [LOST],
    })
  })

  // The stop written again is no stop of the other staff's span, however far the
  // stop of that one is.
  test('leaves a span of another staff to a later stop, where it restates a stop', () => {
    const { spans } = spansOf(kind, [
      [1, 'start', 0],
      [2, 'start', 0],
      [1, 'stop', 3],
      [1, 'stop', 3],
      [2, 'stop', 15],
    ])

    expect(spans).toEqual([
      [1, 0, 3],
      [2, 0, 15],
    ])
  })

  // Every stop of the first and the last span is on the other staff.
  test('ends one whose own stop is the only one left for a later start', () => {
    expect(
      spansOf(kind, [
        [1, 'start', 0],
        [2, 'start', 0],
        [1, 'stop', 4],
        [1, 'stop', 4],
        [1, 'start', 4],
        [1, 'stop', 6],
        [1, 'start', 8],
        [2, 'stop', 10],
      ]),
    ).toEqual({
      spans: [
        [1, 0, 4],
        [2, 0, 4],
        [1, 4, 6],
        [1, 8, 10],
      ],
      lost: [],
    })
  })

  test('ends one whose own stop is needed by one of two later starts', () => {
    expect(
      spansOf(
        kind,
        [
          [2, 'start', 0],
          [1, 'stop', 1],
          [1, 'start', 2],
          [1, 'start', 3],
          [3, 'stop', 4],
          [2, 'stop', 5],
        ],
        3,
      ),
    ).toEqual({
      spans: [
        [2, 0, 1],
        [1, 2, 5],
        [1, 3, 4],
      ],
      lost: [],
    })
  })

  test('leaves a span to its own stop where another staff ends the later start', () => {
    expect(
      spansOf(
        kind,
        [
          [2, 'start', 0],
          [1, 'stop', 1],
          [1, 'start', 2],
          [3, 'stop', 3],
          [2, 'stop', 5],
        ],
        3,
      ),
    ).toEqual({
      spans: [
        [2, 0, 5],
        [1, 2, 3],
      ],
      lost: [LOST],
    })
  })
})

// A shift that starts where a stop is written takes a later stop.
test('ends a shift whose own stop a shift needs that starts at a stop with nothing open', () => {
  expect(
    spansOf(SHIFT, [
      [2, 'start', 0],
      [1, 'stop', 1],
      [1, 'stop', 3],
      [1, 'start', 3],
      [2, 'stop', 5],
    ]),
  ).toEqual({
    spans: [
      [2, 0, 1],
      [1, 3, 5],
    ],
    lost: [LOST],
  })
})

test('leaves a hairpin to its own stop past a hairpin of no length on another staff', () => {
  expect(
    spansOf(HAIRPIN, [
      [2, 'start', 0],
      [1, 'stop', 1],
      [1, 'stop', 3],
      [1, 'start', 3],
      [2, 'stop', 5],
    ]),
  ).toEqual({ spans: [[2, 0, 5]], lost: [LOST, LOST] })
})

// The hairpin of no length has the stop at its start, so the stop left over on
// staff 1 ends the hairpin of staff 3.
test('leaves a hairpin to its own stop where a stop past one of no length ends the later start', () => {
  expect(
    spansOf(
      HAIRPIN,
      [
        [2, 'start', 0],
        [1, 'stop', 1],
        [1, 'stop', 2],
        [1, 'start', 2],
        [1, 'start', 3],
        [1, 'stop', 4],
        [3, 'start', 5],
        [1, 'stop', 6],
        [2, 'stop', 7],
      ],
      3,
    ).spans,
  ).toEqual([
    [2, 0, 7],
    [1, 3, 4],
    [3, 5, 6],
  ])
})

// The hairpin of staff 1 that starts beside the restated stop has a stop of its
// own, so only the stop on staff 2 is left for the hairpin of staff 3.
test('ends a hairpin whose own stop a later start needs, beside one with a stop of its own', () => {
  expect(
    spansOf(
      HAIRPIN,
      [
        [1, 'start', 0],
        [2, 'start', 0],
        [1, 'stop', 2],
        [1, 'stop', 2],
        [1, 'start', 2],
        [3, 'start', 3],
        [1, 'stop', 4],
        [2, 'stop', 5],
      ],
      3,
    ),
  ).toEqual({
    spans: [
      [1, 0, 2],
      [2, 0, 2],
      [1, 2, 4],
      [3, 3, 5],
    ],
    lost: [],
  })
})
