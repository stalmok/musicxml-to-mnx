// Marks after a <forward> or a rest that runs past the barline. A mark never
// stands past the end of its measure.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { score } from '../../../tests/support/musicxml.js'

const note = (duration: number, type: string, voice = 1) =>
  `<note><pitch><step>C</step><octave>4</octave></pitch><duration>${String(duration)}</duration>` +
  `<voice>${String(voice)}</voice><type>${type}</type></note>`
const HALF = note(2, 'half')
const LOWER_HALF = note(2, 'half', 2)
const forward = (duration: number) => `<forward><duration>${String(duration)}</duration></forward>`
const back = (duration: number) => `<backup><duration>${String(duration)}</duration></backup>`
const direction = (type: string, offset?: number) =>
  `<direction><direction-type>${type}</direction-type>` +
  `${offset === undefined ? '' : `<offset>${String(offset)}</offset>`}</direction>`
const FORTE = '<dynamics><f/></dynamics>'
const F = direction(FORTE)
const attributes = (body: string) => `<attributes>${body}</attributes>`
const KEY = attributes('<key><fifths>2</fifths></key>')
const TIME = attributes('<time><beats>3</beats><beat-type>4</beat-type></time>')
const TRANSPOSE = '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>'

const BARLINE = { fraction: [1, 2] }

/** Converts measures of 2/4, or of `beats` quarter notes, in one division to the quarter note. */
function convert(measures: readonly string[], beats: number | undefined = 2, start = '') {
  const time = `<time><beats>${String(beats)}</beats><beat-type>4</beat-type></time>`
  const { mnx, warnings } = convertValid(
    score(
      '<part id="P1">' +
        measures
          .map(
            (body, at) =>
              `<measure number="${String(at + 1)}"${at === 0 ? start : ''}>` +
              (at === 0 ? attributes(`<divisions>1</divisions>${time}`) : '') +
              `${body}</measure>`,
          )
          .join('') +
        '</part>',
    ),
  )
  const part = mnx.parts[0]!.measures
  return {
    part,
    score: mnx.global.measures,
    dynamics: part.map((measure) =>
      (measure.dynamics ?? []).map(({ position }) => position.fraction.join('/')),
    ),
    codes: warnings.map(({ code }) => code),
  }
}

describe('a mark after a <forward> past the barline', () => {
  test.each([
    ['at the end of the measure', HALF + forward(1) + F],
    ['before a second voice', HALF + forward(1) + F + back(3) + LOWER_HALF],
    ['after two <forward>s', HALF + forward(1) + forward(1) + F],
    ['after a <backup> short of the barline', HALF + forward(2) + back(1) + F],
    ['with an offset back past the barline', HALF + forward(2) + direction(FORTE, -1)],
    ['with an offset of 0', HALF + forward(1) + direction(FORTE, 0)],
  ])('stands at the barline %s, and nothing is reported', (_, body) => {
    const { dynamics, codes } = convert([body])

    expect(dynamics).toEqual([['1/2']])
    expect(codes).toEqual([])
  })

  test('stands inside the measure where its offset draws it there', () => {
    expect(convert([HALF + forward(1) + direction(FORTE, -2)]).dynamics).toEqual([['1/4']])
  })

  test('is counted into the next measure from the barline', () => {
    expect(convert([HALF + forward(1) + direction(FORTE, 1), HALF]).dynamics).toEqual([[], ['1/4']])
  })

  test('is counted back from the next measure from the barline', () => {
    expect(convert([HALF + forward(1), direction(FORTE, -1) + HALF]).dynamics).toEqual([
      ['1/4'],
      [],
    ])
  })

  test('ends a hairpin and an octave shift at the barline', () => {
    const { part, score } = convert([
      direction('<wedge type="crescendo"/>') +
        direction('<octave-shift type="down" size="8"/>') +
        HALF +
        forward(1) +
        direction('<wedge type="stop"/>') +
        direction('<octave-shift type="stop" size="8"/>'),
    ])

    expect(part[0]?.dynamics).toMatchObject([
      { position: { fraction: [0, 1] }, end: { measure: score[0]?.id, position: BARLINE } },
    ])
    expect(JSON.stringify(part[0]?.ottavas)).not.toContain('[3,4]')
  })

  test('starts a hairpin at the barline', () => {
    const { part } = convert([
      HALF + forward(1) + direction('<wedge type="crescendo"/>'),
      HALF + direction('<wedge type="stop"/>'),
    ])

    expect(part[0]?.dynamics).toMatchObject([{ position: BARLINE }])
  })

  test('stands at the barline whatever its kind', () => {
    const { part, score } = convert([
      HALF +
        forward(1) +
        direction('<words>dolce</words>') +
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute></metronome>',
        ) +
        attributes('<clef><sign>F</sign><line>4</line></clef>') +
        direction('<segno/>') +
        direction('<coda/>') +
        '<sound fine="yes"/><sound dacapo="yes"/>',
    ])

    expect(part[0]?.text).toMatchObject([{ position: BARLINE }])
    expect(part[0]?.clefs).toMatchObject([{ position: BARLINE }])
    expect(score[0]).toMatchObject({
      tempos: [{ location: BARLINE }],
      segno: { location: BARLINE },
      coda: { location: BARLINE },
      fine: { location: BARLINE },
      jump: { location: BARLINE },
    })
  })

  // The rest that ends the measure is drawn as a whole, and states twice that.
  test('stands at the barline before a rest that runs past it too', () => {
    const { part } = convert(
      [
        HALF +
          HALF +
          forward(8) +
          direction('<words>Set by an editor</words>') +
          back(8) +
          '<note><rest/><duration>8</duration><voice>1</voice><type>whole</type></note>',
      ],
      8,
    )

    expect(part[0]?.text).toMatchObject([{ position: { fraction: [2, 1] } }])
    expect(part[0]?.sequences[0]?.content).toMatchObject([
      { duration: { base: 'half' } },
      { duration: { base: 'half' } },
      { duration: { base: 'whole' }, rest: {} },
    ])
  })
})

test('a <backup> after a <forward> past the barline leaves the notes and marks after it in place', () => {
  const { part, dynamics } = convert([
    note(1, 'quarter') + forward(4) + back(4) + F + note(1, 'quarter'),
  ])

  expect(dynamics).toEqual([['1/4']])
  expect(part[0]?.sequences).toMatchObject([
    { content: [{ duration: { base: 'quarter' } }, { duration: { base: 'quarter' } }] },
  ])
  expect(part[0]?.sequences[0]?.content).toHaveLength(2)
})

test('a mark after a <forward> inside a pickup stands where the <forward> ends', () => {
  const { dynamics } = convert([note(1, 'quarter') + forward(1) + F, HALF], 4, ' implicit="yes"')

  expect(dynamics).toEqual([['1/2'], []])
})

// A mark can be written before what runs past the barline, and drawn after it.
describe('a mark with an offset before a rest longer than the measure', () => {
  const rest = (stated: string, duration = 4) =>
    `<note><rest${stated}/><duration>${String(duration)}</duration><voice>1</voice></note>`
  const MARKED = rest(' measure="yes"')

  test.each([
    ['to the barline', 2, [['1/2'], []]],
    ['past the barline, inside the rest', 3, [['1/2'], []]],
    ['to the end of the rest', 4, [['1/2'], []]],
    ['past the end of the rest', 5, [[], ['1/4']]],
    ['inside the measure', 1, [['1/4'], []]],
  ])('is counted %s', (_, offset, dynamics) => {
    expect(convert([direction(FORTE, offset) + MARKED, HALF]).dynamics).toEqual(dynamics)
  })

  test('stands at the barline before a rest that no note value writes', () => {
    expect(convert([direction(FORTE, 3) + rest('', 5), HALF]).dynamics).toEqual([['1/2'], []])
  })

  test('stands at the barline where another voice writes the rest', () => {
    const { dynamics } = convert([direction(FORTE, 3) + LOWER_HALF + back(2) + MARKED, HALF])

    expect(dynamics).toEqual([['1/2'], []])
  })

  test('ends a hairpin at the barline', () => {
    const { part, score } = convert([
      direction('<wedge type="crescendo"/>') + direction('<wedge type="stop"/>', 3) + MARKED,
      HALF,
    ])

    expect(part[0]?.dynamics).toMatchObject([{ end: { measure: score[0]?.id, position: BARLINE } }])
  })
})

// The measure is full where the <forward> starts, so it draws nothing in it.
test.each([
  ['before', direction(FORTE, 3) + HALF + forward(2)],
  ['after', HALF + forward(2) + back(2) + direction(FORTE, 1)],
])('a <forward> from the barline moves no mark %s it', (_, body) => {
  expect(convert([body, HALF]).dynamics).toEqual([[], ['1/4']])
})

// Three eighth notes fit the measure, though the source gives each a half's time.
describe('in a measure its notes run past the time signature of', () => {
  const long = note(2, 'eighth', 2)
  const REST = '<note><rest measure="yes"/><duration>7</duration><voice>1</voice></note>'

  test.each([
    ['with no <forward>', long + long + F + long],
    ['before a <forward>', long + long + F + long + forward(3)],
    ['after a <forward> past them', HALF + forward(5) + back(7) + long + long + F + long],
    ['after a rest past them', REST + back(7) + long + long + F + long],
  ])('a mark at a note keeps its place %s', (_, body) => {
    expect(convert([body]).dynamics).toEqual([['1/1']])
  })

  test('a mark after a <forward> past the notes stands where they end', () => {
    expect(convert([long + long + long + forward(1) + F]).dynamics).toEqual([['3/2']])
  })
})

// The rest that writes the measure a second time makes it no longer.
test.each([
  ['at the barline', 2],
  ['at the end of a shorter measure', 4],
])('a mark after a rest that repeats the rest before it stands %s', (_, beats) => {
  const rest = (type: string) => `<note><rest/><duration>2</duration><voice>1</voice>${type}</note>`
  const multi = attributes('<measure-style><multiple-rest>2</multiple-rest></measure-style>')
  const { dynamics } = convert(
    [
      multi + rest('<type>half</type>') + rest('') + F,
      `<note><rest measure="yes"/><duration>${String(beats)}</duration></note>`,
    ],
    beats,
  )

  expect(dynamics).toEqual([['1/2'], []])
})

describe('what a measure states at its end', () => {
  const PAST = [
    ['a <forward>', HALF + forward(1)],
    ['a measure rest', '<note><rest measure="yes"/><duration>3</duration><voice>1</voice></note>'],
  ] as const

  test.each(PAST)('is not partway through it after %s past the barline', (_, past) => {
    const { score, codes } = convert([past + back(3) + LOWER_HALF + KEY + TIME, note(3, 'half')])

    expect(score[1]).toMatchObject({ key: { fifths: 2 }, time: { count: 3, unit: 4 } })
    expect(codes.filter((code) => code.startsWith('unrepresentable:mid-measure'))).toEqual([])
  })

  // A string sounds a step lower than the source writes it.
  test.each(PAST)('tunes the strings by the transposition stated with it after %s', (_, past) => {
    const strings = ['E', 'A', 'D']
      .map(
        (step, at) =>
          `<staff-tuning line="${String(at + 1)}"><tuning-step>${step}</tuning-step>` +
          '<tuning-octave>3</tuning-octave></staff-tuning>',
      )
      .join('')
    const { part } = convert([
      past +
        attributes(
          `${TRANSPOSE}<staff-details><staff-lines>3</staff-lines>${strings}</staff-details>`,
        ),
    ])

    expect(part[0]?.stringConfigs).toMatchObject([
      {
        position: BARLINE,
        config: {
          strings: [
            { pitch: { step: 'C', octave: 3 } },
            { pitch: { step: 'G', octave: 3 } },
            { pitch: { step: 'D', octave: 3 } },
          ],
        },
      },
    ])
  })
})
