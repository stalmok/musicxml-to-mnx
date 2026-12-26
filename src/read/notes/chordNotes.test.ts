// A chord is one event in MNX, with one stem, one value, one set of beams and,
// in a grace group, one slash. MusicXML states them on each note of the chord,
// so a source may state one on a later note only, or state two that differ.

import { describe, expect, test } from 'vitest'
import { notesOf, readFailure, readValid } from '../../../tests/support/read.js'
import type { Event, GraceGroup } from '../../model/score.js'
import { parseXmlRoot } from '../../xml/parse.js'
import { withChordStatements } from './chordNotes.js'
import { WarningCollector } from '../shared/collector.js'

/** What a test note states besides its pitch. */
interface Written {
  grace?: string
  duration?: number
  /** The <type>, and whatever follows it in the note. */
  rest?: string
}

function note(step: string, { grace, duration, rest = '' }: Written, chord = false): string {
  return (
    `<note>${grace ?? ''}${chord ? '<chord/>' : ''}` +
    `<pitch><step>${step}</step><octave>4</octave></pitch>` +
    `${duration === undefined ? '' : `<duration>${String(duration)}</duration>`}${rest}</note>`
  )
}

/** The notes of one chord, from what each states. */
const chord = (...notes: Written[]): string =>
  notes.map((one, index) => note('CEGB'[index] ?? 'C', one, index > 0)).join('')

const eighth = (more = ''): Written => ({ duration: 2, rest: `<type>eighth</type>${more}` })
const beam = (level: number, kind: string): string =>
  `<beam number="${String(level)}">${kind}</beam>`

function source(body: string): string {
  return (
    '<score-partwise><part id="P1"><measure number="1">' +
    `<attributes><divisions>4</divisions></attributes>${body}</measure></part></score-partwise>`
  )
}

function read(body: string) {
  const warnings = new WarningCollector()
  const measure = readValid(source(body), warnings).parts[0]?.measures[0]
  const content = measure?.sequences[0]?.content ?? []
  return {
    beams: measure?.beams ?? [],
    events: content.filter((item): item is Event => item.kind === 'event'),
    grace: content.find((item): item is GraceGroup => item.kind === 'grace'),
    warnings: warnings.list(),
    codes: warnings.list().map(({ code, element, attribute }) => [code, element, attribute]),
  }
}

describe('the first note of a chord, with what the later notes state', () => {
  // The report is sorted by offset, so a copy must stand where the original does.
  test('keeps the offset of each element it copies', () => {
    const measure = parseXmlRoot(
      `<measure><forward/>${chord(
        { grace: '<grace/>' },
        { grace: '<grace slash="yes"/>', rest: '<type>eighth</type><stem>up</stem>' },
      )}</measure>`,
    ).children
    const [, first, second] = measure
    const whole = withChordStatements(first!, measure, 1)
    const offsets = (of: typeof whole | undefined, names: readonly string[]) =>
      of?.children
        .filter(({ name }) => names.includes(name))
        .map(({ name, offset }) => [name, offset])

    expect(whole).not.toBe(first)
    expect(whole.offset).toBe(first?.offset)
    expect(whole.children[0]?.attributes['slash']).toBe('yes')
    expect(offsets(whole, ['grace', 'pitch'])).toEqual(offsets(first, ['grace', 'pitch']))
    expect(offsets(whole, ['type', 'stem'])).toEqual(offsets(second, ['type', 'stem']))
    expect(offsets(whole, ['type', 'stem'])).toHaveLength(2)
  })
})

describe('the stem of a chord', () => {
  test('is the one a later note states where the first states none', () => {
    const { events, codes } = read(chord(eighth(), eighth('<stem>down</stem>')))

    expect(events[0]?.stemDirection).toBe('down')
    expect(notesOf(events[0])).toHaveLength(2)
    expect(codes).toEqual([])
  })

  test('is the first one stated, and a later note that differs is reported', () => {
    const { events, warnings } = read(
      chord(eighth('<stem>up</stem>'), eighth('\n<stem>down</stem>')),
    )

    expect(events[0]?.stemDirection).toBe('up')
    expect(warnings).toEqual([
      {
        code: 'inconsistent:chord',
        element: 'stem',
        attribute: undefined,
        message:
          'A note of a chord states a <stem> of "down", and the chord already states one of ' +
          '"up". MNX states the stem once for the chord, and the first stated is the one used.',
        context: { part: 'P1', measure: 1, line: 2 },
      },
    ])
  })

  test('compares a third note with the second where the first states none', () => {
    const { events, codes } = read(
      chord(eighth(), eighth('<stem>down</stem>'), eighth('<stem>up</stem>')),
    )

    expect(events[0]?.stemDirection).toBe('down')
    expect(codes).toEqual([['inconsistent:chord', 'stem', undefined]])
  })

  test('is not reported for a note that states none, before one that differs', () => {
    const { codes } = read(chord(eighth('<stem>up</stem>'), eighth(), eighth('<stem>down</stem>')))

    expect(codes).toEqual([['inconsistent:chord', 'stem', undefined]])
  })

  test('says nothing where every note states the same', () => {
    const { codes } = read(chord(eighth('<stem>up</stem>'), eighth('<stem> up </stem>')))

    expect(codes).toEqual([])
  })

  test('reports once a stem MNX cannot state, on whichever note', () => {
    const { events, codes } = read(chord(eighth(), eighth('<stem>double</stem>')))

    expect(events[0]?.stemDirection).toBeUndefined()
    expect(codes).toEqual([['unrepresentable:stem-direction', 'stem', undefined]])
  })

  test('comes from the notes of its own chord alone', () => {
    const { events, codes } = read(
      chord(eighth(), eighth()) + chord(eighth(), eighth('<stem>up</stem>')),
    )

    expect(events.map((event) => event.stemDirection)).toEqual([undefined, 'up'])
    expect(codes).toEqual([])
  })

  test('is found past a direction written between the notes of the chord', () => {
    const words = '<direction><direction-type><words>dolce</words></direction-type></direction>'
    const { events, codes } = read(
      chord(eighth()) + words + note('E', eighth('<stem>up</stem>'), true),
    )

    expect(events[0]?.stemDirection).toBe('up')
    expect(codes).toEqual([])
  })
})

describe('the beams of a chord', () => {
  test('are the ones a later note states where the first states none', () => {
    const { beams, codes } = read(
      chord(eighth(), eighth(beam(1, 'begin'))) + chord(eighth(), eighth(beam(1, 'end'))),
    )

    expect(beams).toEqual([{ events: ['ev1', 'ev2'], beams: [], direction: undefined }])
    expect(codes).toEqual([])
  })

  test('take from a later note a level the first does not state', () => {
    const sixteenth = (more: string): Written => ({
      duration: 1,
      rest: `<type>16th</type>${more}`,
    })
    const { beams, codes } = read(
      chord(sixteenth(beam(1, 'begin')), sixteenth(beam(1, 'begin') + beam(2, 'begin'))) +
        chord(sixteenth(beam(1, 'end')), sixteenth(beam(1, 'end') + beam(2, 'end'))),
    )

    expect(beams).toEqual([
      {
        events: ['ev1', 'ev2'],
        beams: [{ events: ['ev1', 'ev2'], beams: [], direction: undefined }],
        direction: undefined,
      },
    ])
    expect(codes).toEqual([])
  })

  test('are the first stated at each level, and a later note that differs is reported', () => {
    const { beams, warnings } = read(
      chord(eighth('<beam>begin</beam>'), eighth(beam(1, 'begin'))) +
        chord(eighth(beam(1, 'end')), eighth(beam(1, 'continue'))),
    )

    expect(beams.map(({ events }) => events)).toEqual([['ev1', 'ev2']])
    expect(warnings.map(({ code, element, message }) => [code, element, message])).toEqual([
      [
        'inconsistent:chord',
        'beam',
        'A note of a chord states a <beam> of "continue", and the chord already states one of ' +
          '"end" at its level. MNX states the beams once for the chord, and the first stated is ' +
          'the one used.',
      ],
    ])
  })
})

// The first note's own attributes are read with it. A later note's are not.
describe('the attributes of the stem and the beams of a chord', () => {
  const FAN = ['unrepresentable:attribute', 'beam', 'fan']
  const BEAM_COLOR = ['unrepresentable:attribute', 'beam', 'color']
  const STEM_COLOR = ['unrepresentable:attribute', 'stem', 'color']
  const begin = (attributes = '') => eighth(`<beam number="1"${attributes}>begin</beam>`)
  const stem = (attributes = '') => eighth(`<stem${attributes}>up</stem>`)
  const END = chord(eighth(beam(1, 'end')))

  test.each([
    ['a fan', begin, ' fan="accel"', [FAN]],
    ['a color on a beam', begin, ' color="#FF0000"', [BEAM_COLOR]],
    ['a color on a stem', stem, ' color="#FF0000"', [STEM_COLOR]],
    [
      'a fan MusicXML does not define',
      begin,
      ' fan="x"',
      [['unresolved:attribute-value', 'beam', 'fan']],
    ],
    ['a fan of none', begin, ' fan="none"', []],
    ['a position', stem, ' default-y="12"', []],
  ])('are reported alike on the first note and a later one: %s', (_case, written, more, lost) => {
    const first = read(chord(written(more), written()) + END)
    const later = read(chord(written(), written(more)) + END)

    expect(first.codes).toEqual(lost)
    expect(later.codes).toEqual(lost)
    expect(later.warnings.map(({ message }) => message)).toEqual(
      first.warnings.map(({ message }) => message),
    )
  })

  test.each([
    ['the first note', [' fan="rit" color="#FF0000"', ' fan="rit" color="#FF0000"']],
    ['a note between them', ['', ' fan="rit" color="#FF0000"', ' fan="rit" color="#FF0000"']],
  ])('are reported once where a later note restates %s', (_case, notes) => {
    const { codes } = read(chord(...notes.map(begin)) + END)

    expect(codes).toEqual([FAN, BEAM_COLOR])
  })

  test('are reported for each value where two notes differ', () => {
    const { warnings } = read(
      chord(begin(' fan="rit" color="#FF0000"'), begin(' fan="accel" color="#0000FF"')) + END,
    )

    expect(warnings.map(({ attribute }) => attribute)).toEqual(['fan', 'color', 'fan', 'color'])
  })

  test('are compared at one level alone', () => {
    const { codes } = read(
      chord(
        eighth('<beam number="1" fan="rit">begin</beam><beam number="2">begin</beam>'),
        eighth('<beam number="1">begin</beam><beam number="2" fan="rit">begin</beam>'),
      ) + chord(eighth(beam(1, 'end') + beam(2, 'end'))),
    )

    expect(codes).toEqual([FAN, FAN])
  })

  test('are reported once on a stem and a beam only a later note states', () => {
    const more = ' color="#FF0000"'
    const { codes } = read(
      chord(eighth(), eighth(`<stem${more}>up</stem><beam${more} fan="rit">begin</beam>`)) + END,
    )

    expect(codes).toEqual([STEM_COLOR, FAN, BEAM_COLOR])
  })

  // As on the first note, a marker that draws no beam has no fan to lose.
  test.each([
    ['another marker', 'number="1"', 'begin', 'continue', ['inconsistent:chord']],
    ['a level that does not exist', 'number="9"', 'begin', 'begin', ['unresolved:attribute-value']],
    ['a level below the first', 'number="0"', 'begin', 'begin', ['unresolved:attribute-value']],
    ['a level that is no number', 'number="x"', 'begin', 'begin', ['unresolved:attribute-value']],
    ['undefined text', 'number="1"', 'middle', 'middle', ['unresolved:element-value']],
  ])('say nothing of the fan of %s', (_case, level, first, later, expected) => {
    const { codes } = read(
      chord(
        eighth(`<beam ${level}>${first}</beam>`),
        eighth(`<beam ${level} fan="rit">${later}</beam>`),
      ) + END,
    )

    expect(codes.map(([code]) => code)).toEqual(expected)
  })

  test('say nothing of the fan of a marker that only a note between them states', () => {
    const { codes } = read(
      chord(
        begin(),
        eighth(beam(1, 'continue')),
        eighth('<beam number="1" fan="rit">continue</beam>'),
      ) + END,
    )

    expect(codes.map(([code]) => code)).toEqual(['inconsistent:chord', 'inconsistent:chord'])
  })

  test('are reported where only a marker that is not used states the same fan', () => {
    const { codes } = read(
      chord(begin(), eighth('<beam number="1" fan="rit">continue</beam>'), begin(' fan="rit"')) +
        END,
    )

    expect(codes).toEqual([['inconsistent:chord', 'beam', undefined], FAN])
  })

  test('are reported at the eighth level, which is the last one there is', () => {
    const { codes } = read(
      chord(
        eighth('<beam number="8" fan="rit">forward hook</beam>'),
        eighth('<beam number="8" fan="accel">forward hook</beam>'),
      ),
    )

    expect(codes).toEqual([FAN, FAN])
  })
})

describe('a beam level that is not a number', () => {
  test('is reported once where two notes of a chord state it', () => {
    const { codes } = read(
      chord(eighth('<beam number="x">begin</beam>'), eighth('<beam number="x">begin</beam>')),
    )

    expect(codes).toEqual([['unresolved:attribute-value', 'beam', 'number']])
  })
})

describe('the slash of a grace chord', () => {
  const graceChord = (...slashes: string[]) =>
    chord(...slashes.map((slash) => ({ grace: `<grace${slash}/>`, rest: '<type>eighth</type>' }))) +
    note('A', eighth())

  test('is the one a later note states where the first states none', () => {
    const { grace, codes } = read(graceChord('', ' slash="yes"'))

    expect(grace?.slashed).toBe(true)
    expect(codes).toEqual([])
  })

  test.each([
    ['yes', 'no', true],
    ['no', 'yes', false],
  ])('is "%s" where the first note says so and a later one says "%s"', (first, later, slashed) => {
    const { grace, warnings } = read(graceChord(` slash="${first}"`, ` slash="${later}"`))

    expect(grace?.slashed).toBe(slashed)
    expect(warnings.map((w) => [w.code, w.element, w.attribute, w.message])).toEqual([
      [
        'inconsistent:chord',
        'grace',
        'slash',
        `A note of a chord states a slash of "${later}" on its <grace>, and the chord already ` +
          `states "${first}". MNX states the slash once for the chord, and the first stated is ` +
          'the one used.',
      ],
    ])
  })

  test('says nothing of a later note that states none', () => {
    const { grace, codes } = read(graceChord(' slash="yes"', ''))

    expect(grace?.slashed).toBe(true)
    expect(codes).toEqual([])
  })

  test('keeps the other attributes of the first note', () => {
    const { grace, codes } = read(graceChord(' steal-time-previous="20"', ' slash="yes"'))

    expect(grace).toMatchObject({ slashed: true, graceType: 'stealPrevious' })
    expect(codes).toEqual([['unrepresentable:grace-time', 'grace', undefined]])
  })

  test('is not compared where only one of the notes is a grace note', () => {
    const { codes } = read(
      chord(eighth(), { ...eighth(), grace: '<grace slash="yes"/>', duration: 2 }),
    )

    expect(codes).toEqual([['inconsistent:grace', 'chord', undefined]])
  })
})

describe('the written value of a chord', () => {
  const report = (later: string, first: string) =>
    `A note of a chord is written as ${later}, and the chord as ${first}. MNX states the value ` +
    'once for the chord, and the first stated is the one used.'

  test.each([
    ['another type', '<type>quarter</type>', 'type', 'a quarter'],
    ['a dot more', '<type>eighth</type><dot/>', 'type', 'a dotted eighth'],
    ['a dot and no type', '<dot/>', 'dot', 'a dotted eighth'],
  ])('reports a later note with %s that lasts as long', (_case, rest, element, later) => {
    const { events, warnings } = read(chord(eighth(), { duration: 2, rest }))

    expect(events[0]?.value).toEqual({ base: 'eighth', dots: 0 })
    expect(warnings.map((w) => [w.code, w.element, w.message])).toEqual([
      ['inconsistent:chord', element, report(later, 'an eighth')],
    ])
  })

  test('reports a later note with a dot less', () => {
    const { events, warnings } = read(
      chord(
        { duration: 3, rest: '<type>eighth</type><dot/>' },
        { duration: 3, rest: '<type>eighth</type>' },
      ),
    )

    expect(events[0]?.value).toEqual({ base: 'eighth', dots: 1 })
    expect(warnings.map((w) => [w.code, w.message])).toEqual([
      ['inconsistent:chord', report('an eighth', 'a dotted eighth')],
    ])
  })

  test('says nothing of a later note that states no value', () => {
    expect(read(chord(eighth('<dot/>'), { duration: 2 })).codes).toEqual([
      ['inconsistent:duration', 'note', undefined],
    ])
  })

  test('is the one a later note of a grace chord states where the first states none', () => {
    const { grace, codes } = read(
      chord(
        { grace: '<grace/>' },
        { grace: '<grace/>', rest: '<type>16th</type><dot/>' },
        { grace: '<grace/>', rest: '<type>16th</type><dot/>' },
      ) + note('A', eighth()),
    )

    expect(grace?.content[0]?.value).toEqual({ base: '16th', dots: 1 })
    expect(codes).toEqual([])
  })

  test('is the written one a later note states where the first states its length alone', () => {
    const { events, codes } = read(
      chord({ duration: 2 }, { duration: 2, rest: '<type>quarter</type>' }),
    )

    expect(events[0]?.value).toEqual({ base: 'quarter', dots: 0 })
    expect(codes).toEqual([['inconsistent:duration', 'note', undefined]])
  })

  test('keeps the dots of a first note that states no type', () => {
    const { events, warnings } = read(
      chord({ duration: 3, rest: '<dot/>' }, { duration: 3, rest: '<type>eighth</type><dot/>' }),
    )

    expect(events[0]?.value).toEqual({ base: 'eighth', dots: 1 })
    expect(warnings).toEqual([])
  })

  test('counts the ratio of a tuplet by the type a later note states', () => {
    const ratio =
      '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
      '</time-modification>'
    const typed = { duration: 4, rest: `<type>eighth</type>${ratio}` }
    const body =
      chord({ duration: 4, rest: ratio }, typed) + chord(typed, typed) + chord(typed, typed)
    const warnings = new WarningCollector()
    const score = readValid(
      source(body).replace('<divisions>4</divisions>', '<divisions>12</divisions>'),
      warnings,
    )

    expect(score.parts[0]?.measures[0]?.sequences[0]?.content).toMatchObject([
      { kind: 'tuplet', inner: { value: { base: 'eighth', dots: 0 }, multiple: 3 } },
    ])
    expect(warnings.list()).toEqual([])
  })

  test('reports an attribute of the type a later note lends once', () => {
    const { codes } = read(
      chord({ duration: 2 }, { duration: 2, rest: '<type size="cue">eighth</type>' }),
    )

    expect(codes).toHaveLength(1)
    expect(codes[0]?.slice(1)).toEqual(['type', 'size'])
  })

  test('is not taken from a grace note that joins a full note, nor compared with it', () => {
    const graceMember = { grace: '<grace/>', rest: '<type>16th</type>' }
    const { events, codes } = read(
      chord({ duration: 2 }, graceMember) + chord(eighth(), graceMember),
    )

    expect(events.map(({ value }) => value.base)).toEqual(['eighth', 'eighth'])
    expect(codes).toEqual([
      ['inconsistent:grace', 'chord', undefined],
      ['inconsistent:grace', 'chord', undefined],
    ])
  })

  test('refuses a chord whose first note states neither a value nor a length', () => {
    const body = chord({}, { rest: '<type>eighth</type>' })

    expect(readFailure(source(body)).message).toContain(
      'A <note> states neither a <type> nor a <duration>.',
    )
  })
})
