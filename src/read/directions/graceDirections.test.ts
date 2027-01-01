// Where a direction starts a mark among grace notes. Grace notes take none of
// the measure's time, so they stand at the position of the note they ornament. MNX
// reads a position with no grace index as before all of them, and counts back
// from the note, which is 0.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'

const direction = (type: string, more = '') =>
  `<direction><direction-type>${type}</direction-type>${more}</direction>`
const note = (staff = 1, voice = 1) =>
  '<note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration>' +
  `<voice>${String(voice)}</voice><type>quarter</type><staff>${String(staff)}</staff></note>`
const grace = (staff = 1, chord = false) =>
  `<note><grace/>${chord ? '<chord/>' : ''}<pitch><step>${chord ? 'F' : 'D'}</step>` +
  `<octave>5</octave></pitch><voice>1</voice><type>eighth</type>` +
  `<staff>${String(staff)}</staff></note>`
const back = (by: number) => `<backup><duration>${String(by)}</duration></backup>`
const DYNAMIC = '<dynamics><p/></dynamics>'
const P = direction(DYNAMIC)

const attributes = (staves: number, more = '') =>
  `<attributes><divisions>1</divisions><staves>${String(staves)}</staves>${more}</attributes>`

function convert(body: string, staves = 1) {
  const { mnx, warnings } = convertValid(
    '<score-partwise><part-list><score-part id="P1"><part-name>Flute</part-name></score-part>' +
      `</part-list><part id="P1"><measure number="1">${attributes(staves)}${body}</measure></part>` +
      '</score-partwise>',
  )
  return { mnx, lost: warnings.map(({ code, element }) => [code, element]) }
}

/** The position each mark starts at, as quarters of the measure and the grace index. */
function placed(body: string, staves = 1) {
  const {
    dynamics = [],
    text = [],
    ottavas = [],
  } = convert(body, staves).mnx.parts[0]?.measures[0] ?? {}
  return [...dynamics, ...text, ...ottavas].map(({ position }) => [
    position && position.fraction[0] / position.fraction[1],
    position?.graceIndex,
  ])
}

describe('a mark that starts among grace notes', () => {
  test.each([
    ['a dynamic', DYNAMIC, ''],
    ['a text', '<words>dolce</words>', ''],
    ['a rehearsal mark', '<rehearsal enclosure="none">A</rehearsal>', ''],
    ['wording alone', '<dynamics><other-dynamics>dolce</other-dynamics></dynamics>', ''],
    ['a hairpin', '<wedge type="crescendo"/>', direction('<wedge type="stop"/>')],
    [
      'an octave shift',
      '<octave-shift type="down" size="8"/>',
      direction('<octave-shift type="stop" size="8"/>'),
    ],
  ])('is on the note after them where it is %s', (_, type, stop) => {
    expect(placed(note() + grace() + grace() + direction(type) + note() + stop)).toEqual([
      [0.25, 0],
    ])
  })

  test('is on the next grace note', () => {
    expect(placed(grace() + P + grace() + grace() + note())).toEqual([[0, 2]])
  })

  test('counts a chord of grace notes once', () => {
    expect(placed(grace() + P + grace() + grace(1, true) + note())).toEqual([[0, 1]])
  })

  test('is after the grace notes that end a measure', () => {
    expect(placed(note() + grace() + P)).toEqual([[0.25, 0]])
  })

  test('states no grace index before them', () => {
    expect(placed(P + grace() + note())).toEqual([[0, undefined]])
  })

  test('states no grace index after the note they ornament', () => {
    expect(placed(grace() + note() + P + note())).toEqual([[0.25, undefined]])
  })

  test('states no grace index where another voice is written after them', () => {
    expect(placed(note() + grace() + note() + back(1) + P + note(1, 2))).toEqual([
      [0.25, undefined],
    ])
  })
})

describe('a mark that another voice writes again', () => {
  const again = (mark: string) => back(1) + mark + note(1, 2)

  test.each([
    ['a dynamic', P, ''],
    ['a text', direction('<words>dolce</words>'), ''],
    ['a hairpin', direction('<wedge type="crescendo"/>'), direction('<wedge type="stop"/>')],
  ])('is written once, on the note after the grace notes, where it is %s', (_, mark, stop) => {
    expect(placed(grace() + mark + note() + stop + again(mark) + stop)).toEqual([[0, 0]])
  })

  test('is written once where the voice with the grace notes comes second', () => {
    expect(placed(P + note(1, 2) + back(1) + grace() + P + note())).toEqual([[0, 0]])
  })

  test('is a mark of its own on another of the grace notes', () => {
    expect(placed(grace() + P + grace() + P + note())).toEqual([
      [0, 1],
      [0, 0],
    ])
  })

  test('is a mark of its own before the grace notes', () => {
    const marked = note().replace('</note>', `<notations>${DYNAMIC}</notations></note>`)
    const both = [
      [0, undefined],
      [0, 0],
    ]

    expect(placed(P + grace() + marked)).toEqual(both)
    expect(placed(P + grace() + P + note())).toEqual(both)
  })

  test('is written once before the grace notes of the other voice', () => {
    expect(placed(P + grace() + note() + again(P))).toEqual([[0, undefined]])
    expect(placed(P + note(1, 2) + back(1) + P + grace() + note())).toEqual([[0, undefined]])
  })

  test("is written once where it is the wording of a hairpin's stop", () => {
    const wording = '<dynamics><other-dynamics>subito</other-dynamics></dynamics>'
    const { mnx } = convert(
      direction(
        '<wedge type="crescendo"/><dynamics><other-dynamics>poco</other-dynamics></dynamics>',
      ) +
        note() +
        grace() +
        direction(`<wedge type="stop"/>${wording}`) +
        direction(wording) +
        note(),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toHaveLength(1)
  })
})

describe('an offset on a direction among grace notes', () => {
  const offset = (type: string, by: number) => direction(type, `<offset>${String(by)}</offset>`)

  test('leaves the grace index out where it moves the mark', () => {
    expect(
      placed(
        note() +
          grace() +
          offset(DYNAMIC, 1) +
          offset('<wedge type="crescendo"/>', -1) +
          offset('<octave-shift type="down" size="8"/>', 1) +
          note() +
          note() +
          direction('<wedge type="stop"/>') +
          direction('<octave-shift type="stop" size="8"/>'),
      ),
    ).toEqual([
      [0.5, undefined],
      [0, undefined],
      [0.5, undefined],
    ])
  })

  test('keeps it where it is zero', () => {
    expect(placed(grace() + offset(DYNAMIC, 0) + note())).toEqual([[0, 0]])
  })
})

describe('a direction in a part of two staves', () => {
  const onStaff = (staff: number) => direction(DYNAMIC, `<staff>${String(staff)}</staff>`)

  test.each([
    ['those of its staff', onStaff(2), 2],
    ['those of its staff, after others', grace(1) + onStaff(2), 2],
    ['those of any staff where it names none', P, 2],
    ['none on the other staff', onStaff(1), 1],
  ])('stands before the grace notes after it, %s', (_, first, marks) => {
    const second = first.replace(grace(1), '')

    expect(placed(first + grace(2) + second + note(2), 2)).toHaveLength(marks)
  })

  test('waits for the grace notes of its staff past those of the other', () => {
    expect(placed(onStaff(1) + grace(2) + grace(1) + onStaff(1) + note(1), 2)).toEqual([
      [0, undefined],
      [0, 0],
    ])
  })

  test('is not before the grace notes of the other staff', () => {
    const second = grace(1) + onStaff(1) + note(1)

    expect(placed(onStaff(1) + grace(2) + note(2, 2) + back(1) + second, 2)).toEqual([[0, 0]])
  })

  test.each([
    ['on the staff of the grace notes', onStaff(2), 0],
    ['on every staff', P, 0],
    ['on the other staff', onStaff(1), undefined],
  ])('counts the grace notes it applies to %s', (_, mark, graceIndex) => {
    expect(placed(grace(2) + mark + note(2), 2)).toEqual([[0, graceIndex]])
  })
})

test('wording left over at the stop of a hairpin is on the note after the grace notes', () => {
  const worded = (wedge: string, words: string) =>
    direction(
      `<wedge type="${wedge}"/><dynamics><other-dynamics>${words}</other-dynamics></dynamics>`,
    )
  const { mnx } = convert(
    worded('crescendo', 'poco') + note() + grace() + worded('stop', 'subito') + note(),
  )

  expect(mnx.parts[0]?.measures[0]?.text).toMatchObject([
    { text: [{ text: 'subito' }], position: { fraction: [1, 4], graceIndex: 0 } },
  ])
})

describe('a mark that starts after grace notes where the part changes instrument', () => {
  const change =
    '<attributes><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>'
  const split = (first: string, second: string) => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part-list><score-part id="P1"><part-name>Flute</part-name></score-part>' +
        `</part-list><part id="P1"><measure number="1">${attributes(1)}${first}</measure>` +
        `<measure number="2">${second}</measure></part></score-partwise>`,
    )
    // The start and the end of each mark, by the part and the measure it is in.
    const spans = mnx.parts.map(({ measures }) =>
      measures.map(({ dynamics = [], ottavas = [] }) =>
        [...dynamics, ...ottavas].map((mark) => [
          mark.position,
          'end' in mark ? mark.end.position : undefined,
        ]),
      ),
    )
    return { spans, lost: warnings.map(({ code }) => code) }
  }
  const at = (num: number, den: number, graceIndex?: number) => ({
    fraction: [num, den],
    ...(graceIndex === undefined ? {} : { graceIndex }),
  })
  // Each with where it ends, and where its first piece does.
  const SPANS = [
    ['a hairpin', '<wedge type="crescendo"/>', '<wedge type="stop"/>', at(1, 4), at(0, 1)],
    [
      'an octave shift',
      '<octave-shift type="down" size="8"/>',
      '<octave-shift type="stop" size="8"/>',
      at(0, 1),
      at(1, 4, 0),
    ],
  ] as const

  test('is the mark of the instrument that enters there', () => {
    const { spans, lost } = split(note() + grace() + P + change + note(), note())

    expect(spans).toEqual([
      [[], []],
      [[[at(1, 4, 0), undefined]], []],
    ])
    expect(lost).toEqual([])
  })

  test.each([
    ['before the only one', '', undefined],
    ['before the last of two', grace(), 1],
  ])(
    'cuts a hairpin that starts among the last grace notes of a measure %s',
    (_, first, graceIndex) => {
      const start = direction('<wedge type="crescendo"/>')
      const { spans, lost } = split(
        note() + first + start + grace(),
        change + note() + direction('<wedge type="stop"/>'),
      )

      expect(spans).toEqual([
        [[[at(1, 4, graceIndex), at(0, 1)]], []],
        [[], [[at(0, 1), at(1, 4)]]],
      ])
      expect(lost).toEqual(['unrepresentable:instrument-change'])
    },
  )

  // The octave shift names no staff, and the first staff has no notes for it.
  test('ends an octave shift over no note of its staff where it starts', () => {
    const { mnx } = convertValid(
      '<score-partwise><part-list><score-part id="P1"><part-name>Harp</part-name></score-part>' +
        `</part-list><part id="P1"><measure number="1">${attributes(2)}` +
        `${direction('<octave-shift type="down" size="8"/>')}${grace(2)}${note(2)}</measure>` +
        `<measure number="2">${change}${note(2)}` +
        `${direction('<octave-shift type="stop" size="8"/>')}</measure></part></score-partwise>`,
    )

    expect(mnx.parts[0]?.measures[0]?.ottavas).toMatchObject([
      { position: at(0, 1), end: { measure: 'm1', position: at(0, 1) } },
    ])
    expect(mnx.parts[0]?.measures[0]?.ottavas?.[0]?.end.position).toStrictEqual(at(0, 1))
  })

  test('gives a hairpin to the next instrument past the grace notes of another voice', () => {
    const start = direction('<wedge type="crescendo"/>')
    const other = back(1) + (note() + grace()).replaceAll('<voice>1<', '<voice>2<')
    const { spans, lost } = split(
      note() + start + other,
      change + note() + direction('<wedge type="stop"/>'),
    )

    expect(spans).toEqual([
      [[], []],
      [[], [[at(0, 1), at(1, 4)]]],
    ])
    expect(lost).toEqual([])
  })

  test('gives a hairpin to the next instrument past the grace notes of another staff', () => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part-list><score-part id="P1"><part-name>Harp</part-name></score-part>' +
        `</part-list><part id="P1"><measure number="1">${attributes(2)}` +
        `${note(2, 2)}${grace(2).replace('<voice>1', '<voice>2')}${back(1)}${note()}` +
        `${direction('<wedge type="crescendo"/>', '<staff>1</staff>')}</measure>` +
        `<measure number="2">${change}${note()}` +
        `${direction('<wedge type="stop"/>', '<staff>1</staff>')}</measure></part></score-partwise>`,
    )

    expect(mnx.parts.map(({ measures }) => measures.map((each) => each.dynamics?.length))).toEqual([
      [undefined, undefined],
      [undefined, 1],
    ])
    expect(warnings).toEqual([])
  })

  test('is a hairpin over the last grace note before the change', () => {
    const { spans, lost } = split(
      note() +
        grace() +
        direction('<wedge type="crescendo"/>') +
        grace() +
        direction('<wedge type="stop"/>') +
        change +
        note(),
      note(),
    )

    expect(spans).toEqual([
      [[[at(1, 4, 1), at(1, 4, 0)]], []],
      [[], []],
    ])
    expect(lost).toEqual([])
  })

  test.each(SPANS)(
    'keeps the grace index on the first piece alone of %s',
    (_, start, stop, end, cut) => {
      const { spans } = split(
        note() + grace() + direction(start) + note(),
        change + note() + direction(stop),
      )

      expect(spans[0]).toEqual([[[at(1, 4, 0), cut]], []])
      expect(spans[1]).toEqual([[], [[at(0, 1), end]]])
    },
  )

  test.each(SPANS)(
    'gives %s after the last grace notes to the next instrument',
    (_, start, stop, end) => {
      const { spans, lost } = split(
        note() + grace() + direction(start),
        change + note() + direction(stop),
      )

      expect(spans).toEqual([
        [[], []],
        [[], [[at(0, 1), end]]],
      ])
      expect(lost).toEqual([])
    },
  )
})

describe('a clef, a line count or a tempo among grace notes', () => {
  const clef = (sign: string, line: number, staff = '') =>
    `<attributes><clef${staff}><sign>${sign}</sign><line>${String(line)}</line></clef></attributes>`
  const BASS = clef('F', 4)
  const ALTO = clef('C', 3)
  const LINES =
    '<attributes><staff-details><staff-lines>1</staff-lines></staff-details></attributes>'
  const tempo = (bpm: number) =>
    direction(
      `<metronome><beat-unit>quarter</beat-unit><per-minute>${String(bpm)}</per-minute></metronome>`,
    )
  const FAST = tempo(120)
  const read = (body: string, staves = 1) => {
    const { mnx, lost } = convert(body, staves)
    const { clefs = [], staffConfigs = [] } = mnx.parts[0]?.measures[0] ?? {}
    const tempos = (mnx.global.measures[0]?.tempos ?? []).map(({ location }) => location)
    return {
      places: [...[...clefs, ...staffConfigs].map(({ position }) => position), ...tempos],
      signs: clefs.map((each) => each.clef.sign),
      lost,
    }
  }
  const at = (num: number, den: number, graceIndex?: number) => ({
    fraction: [num, den],
    ...(graceIndex === undefined ? {} : { graceIndex }),
  })

  describe.each([
    ['a clef', BASS],
    ['a line count', LINES],
    ['a tempo', FAST],
  ])('where it is %s', (_, mark) => {
    test.each([
      ['after them', note() + grace() + mark + note(), at(1, 4, 0)],
      ['between them', note() + grace() + mark + grace() + note(), at(1, 4, 1)],
      ['before them', note() + mark + grace() + note(), at(1, 4)],
      ['after the last of the measure', note() + grace() + mark, at(1, 4, 0)],
      ['after those that open the measure', grace() + mark + note(), at(0, 1, 0)],
      ['before those that open the measure', mark + grace() + note(), undefined],
      ['on a note with none', note() + mark + note(), at(1, 4)],
    ])('states its place %s', (_place, body, place) => {
      expect(read(body).places).toEqual([place])
    })

    test('is written once where another voice writes it again', () => {
      expect(read(grace() + mark + note() + back(1) + mark + note(1, 2)).places).toEqual([
        at(0, 1, 0),
      ])
    })
  })

  test.each([
    ['a clef', BASS],
    ['a tempo', FAST],
  ])('takes its place from the voice with the grace notes where it is %s', (_, mark) => {
    expect(read(mark + note(1, 2) + back(1) + grace() + mark + note()).places).toEqual([
      at(0, 1, 0),
    ])
  })

  test('is a clef for the grace notes and another for their note', () => {
    expect(read(note() + BASS + grace() + ALTO + note())).toEqual({
      places: [at(1, 4), at(1, 4, 0)],
      signs: ['F', 'C'],
      lost: [],
    })
  })

  test('is a tempo for the grace notes and another for their note', () => {
    const { places, lost } = read(note() + FAST + grace() + tempo(60) + note())

    expect(places).toEqual([at(1, 4), at(1, 4, 0)])
    expect(lost).toEqual([])
  })

  test('is the same tempo again after another for a grace note', () => {
    const { places, lost } = read(FAST + grace() + tempo(60) + grace() + FAST + note())

    expect(places).toEqual([undefined, at(0, 1, 1), at(0, 1, 0)])
    expect(lost).toEqual([])
  })

  test.each([
    ['after', (graced: string, plain: string) => graced + back(1) + plain],
    ['before', (graced: string, plain: string) => plain + back(1) + graced],
  ])('keeps the clef for the grace notes where a voice %s states the other', (_, both) => {
    const graced = BASS + grace() + ALTO + note()
    const { places, signs, lost } = read(both(graced, ALTO + note(1, 2)))

    expect(new Set(places)).toEqual(new Set([undefined, at(0, 1, 0)]))
    expect(new Set(signs)).toEqual(new Set(['F', 'C']))
    expect(lost).toEqual([])
  })

  test('replaces another clef written before the same grace note', () => {
    expect(read(grace() + BASS + ALTO + note())).toEqual({
      places: [at(0, 1, 0)],
      signs: ['C'],
      lost: [['unrepresentable:clef', 'clef']],
    })
  })

  test('counts the grace notes of the staff of the clef', () => {
    expect(read(grace(2) + clef('F', 4, ' number="2"') + note(2), 2).places).toEqual([at(0, 1, 0)])
    expect(read(note() + grace(2) + BASS + note(2), 2).places).toEqual([at(1, 4)])
  })
})

describe('a segno, a coda, a Fine, a jump or a string tuning among grace notes', () => {
  const tuningOf = (steps: string) =>
    '<attributes><staff-details>' +
    [...steps]
      .map(
        (step, at) =>
          `<staff-tuning line="${String(at + 1)}"><tuning-step>${step}</tuning-step>` +
          '<tuning-octave>3</tuning-octave></staff-tuning>',
      )
      .join('') +
    '</staff-details></attributes>'
  const accords = (steps: string) =>
    '<scordatura>' +
    [...steps]
      .map(
        (step, at) =>
          `<accord string="${String(at + 1)}"><tuning-step>${step}</tuning-step>` +
          '<tuning-octave>3</tuning-octave></accord>',
      )
      .join('') +
    '</scordatura>'
  const barline = (inner: string) => `<barline>${inner}</barline>`
  const SEGNO = direction('<segno/>')
  const CODA = direction('<coda/>')
  const FINE = '<sound fine="yes"/>'
  const DA_CAPO = '<sound dacapo="yes"/>'
  const worded = (sound: string) => direction('<words>here</words>', sound)
  const TUNING = tuningOf('EAD')
  const read = (body: string, staves = 1) => {
    const { mnx, lost } = convert(body, staves)
    const { segno, coda, fine, jump } = mnx.global.measures[0] ?? {}
    const configs = mnx.parts[0]?.measures[0]?.stringConfigs ?? []
    return {
      places: [
        ...configs.map(({ position }) => position),
        ...[segno, coda, fine, jump].flatMap((mark) => (mark ? [mark.location] : [])),
      ],
      lost: lost.filter(([code]) => code !== 'unrepresentable:jump-wording'),
    }
  }
  const at = (num: number, den: number, graceIndex?: number) => ({
    fraction: [num, den],
    ...(graceIndex === undefined ? {} : { graceIndex }),
  })

  describe.each([
    ['a segno', SEGNO],
    ['a coda', CODA],
    ['a Fine', FINE],
    ['a jump', DA_CAPO],
    ['a Fine in a direction', worded(FINE)],
    ['a jump in a direction', worded(DA_CAPO)],
    ['a string tuning', TUNING],
    ['a scordatura', direction(accords('EAD'))],
  ])('where it is %s', (_, mark) => {
    test.each([
      ['after them', note() + grace() + mark + note(), at(1, 4, 0)],
      ['between them', note() + grace() + mark + grace() + note(), at(1, 4, 1)],
      ['before them', note() + mark + grace() + note(), at(1, 4)],
      ['after the last of the measure', note() + grace() + mark, at(1, 4, 0)],
      ['after those that open the measure', grace() + mark + note(), at(0, 1, 0)],
      ['on a note with none', note() + mark + note(), at(1, 4)],
    ])('states its place %s', (_place, body, place) => {
      expect(read(body)).toEqual({ places: [place], lost: [] })
    })

    test('takes its place from the voice with the grace notes', () => {
      const graced = note() + grace() + mark + note()
      const plain = note(1, 2) + mark + note(1, 2)

      expect(read(graced + back(2) + plain)).toEqual({ places: [at(1, 4, 0)], lost: [] })
      expect(read(plain + back(2) + graced)).toEqual({ places: [at(1, 4, 0)], lost: [] })
    })
  })

  test.each([
    ['a segno', '<segno/>'],
    ['a coda', '<coda/>'],
  ])('is after the last ones of the measure where %s is on the barline', (_, sign) => {
    expect(read(note() + grace() + barline(sign)).places).toEqual([at(1, 4, 0)])
  })

  test.each([
    ['a segno', SEGNO],
    ['a scordatura', direction(accords('EAD'))],
  ])('is where the cursor is where an offset draws %s in another measure', (_, mark) => {
    const moved = mark.replace('</direction>', '<offset>-2</offset></direction>')
    const { mnx } = convertValid(
      '<score-partwise><part id="P1">' +
        `<measure number="1">${attributes(1)}${note()}</measure>` +
        `<measure number="2">${note()}${grace()}${moved}${note()}</measure></part></score-partwise>`,
    )
    const { segno } = mnx.global.measures[1] ?? {}
    const [config] = mnx.parts[0]?.measures[1]?.stringConfigs ?? []

    expect([segno?.location ?? config?.position]).toEqual([at(1, 4, 0)])
  })

  test('states no grace index where an offset moves it in its measure', () => {
    const moved = direction('<segno/>', '<offset>-1</offset>')

    expect(read(note() + grace() + moved + note()).places).toEqual([at(0, 1)])
  })

  test.each([
    ['segno', SEGNO],
    ['coda', CODA],
    ['sound', FINE],
    ['sound', DA_CAPO],
  ])('is a second %s on another of the grace notes, which is reported', (element, mark) => {
    expect(read(grace() + mark + grace() + mark + note())).toEqual({
      places: [at(0, 1, 1)],
      lost: [['unrepresentable:element', element]],
    })
  })

  test('is a tuning for the grace notes and another for their note', () => {
    expect(read(note() + TUNING + grace() + tuningOf('DAD') + note())).toEqual({
      places: [at(1, 4), at(1, 4, 0)],
      lost: [],
    })
  })

  test('is a tuning replaced by another before the same grace note', () => {
    expect(read(grace() + TUNING + tuningOf('DAD') + note())).toEqual({
      places: [at(0, 1, 0)],
      lost: [['unrepresentable:string-config', 'staff-tuning']],
    })
  })

  test('is a tuning after grace notes on any staff of the part', () => {
    expect(read(grace(2) + TUNING + note(2), 2).places).toEqual([at(0, 1, 0)])
  })
})

const inSecond = (body: string) => body.replaceAll('<voice>1<', '<voice>2<')
const spanOf = (body: string, staves = 1) => {
  const { mnx, lost } = convert(body, staves)
  const { dynamics = [], ottavas = [] } = mnx.parts[0]?.measures[0] ?? {}
  return {
    ends: [...dynamics, ...ottavas].map((span) => 'end' in span && span.end.position),
    lost,
  }
}
const place = (num: number, den: number, graceIndex?: number) => ({
  fraction: [num, den],
  ...(graceIndex === undefined ? {} : { graceIndex }),
})
const SPANS = [
  ['a hairpin', direction('<wedge type="crescendo"/>'), direction('<wedge type="stop"/>')],
  [
    'an octave shift',
    direction('<octave-shift type="down" size="8"/>'),
    direction('<octave-shift type="stop" size="8"/>'),
  ],
] as const

describe('the end of a span among the grace notes of two voices', () => {
  const OTHER = inSecond(note() + grace() + grace() + note())

  test.each(SPANS)('counts those of the voice of the stop, for %s', (_, start, stop) => {
    const first = start + note() + grace() + stop + note()

    expect(spanOf(first + back(2) + OTHER)).toEqual({ ends: [place(1, 4, 1)], lost: [] })
    expect(spanOf(OTHER + back(2) + first)).toEqual({ ends: [place(1, 4, 1)], lost: [] })
  })

  test('is before the grace notes of its voice where the stop is written before them', () => {
    const { ends } = spanOf(OTHER + back(2) + SPANS[0][1] + note() + SPANS[0][2] + grace() + note())

    expect(ends).toEqual([place(1, 4)])
  })

  // A hairpin ends at the beat, and an octave shift on the last note before it.
  test.each([
    [...SPANS[0], place(1, 4)],
    [...SPANS[1], place(0, 1)],
  ])('is before those of another voice where its own has none, for %s', (_, start, stop, end) => {
    const plain = start + note() + stop + note()

    expect(spanOf(plain + back(2) + OTHER)).toEqual({ ends: [end], lost: [] })
    expect(spanOf(OTHER + back(2) + plain)).toEqual({ ends: [end], lost: [] })
  })

  test.each([
    [...SPANS[0], place(1, 4)],
    [...SPANS[1], place(0, 1)],
  ])('is before them where only a <backup> leads back to the stop of %s', (_, start, stop, end) => {
    const named = stop.replace('</direction>', '<voice>2</voice></direction>')

    for (const written of [stop, named]) {
      expect(spanOf(start + OTHER + back(1) + written)).toEqual({ ends: [end], lost: [] })
    }
  })

  test('does not lengthen a hairpin that a voice with none starts at that beat', () => {
    const [, start, stop] = SPANS[0]
    const graced = note() + grace() + grace() + stop + note()
    const plain = inSecond(note() + start + note())

    for (const body of [graced + back(2) + plain, plain + back(2) + graced]) {
      expect(spanOf(body)).toEqual({ ends: [], lost: [['unclosed:spanner', 'wedge']] })
    }
  })

  describe('where the stop names no voice and two hairpins are open', () => {
    const [, start, stop] = SPANS[0]
    const named = (body: string, voice = 2) =>
      body.replace('</direction>', `<voice>${String(voice)}</voice></direction>`)
    const over = (...directions: string[]) => directions.map((each) => each + note()).join('')

    test.each([
      ['has no later stop', over(start, named(start), stop, stop), 0],
      ['has a later stop of another voice', over(start, named(start), stop, named(stop, 3)), 0],
      [
        'has a later stop, as the older one has',
        over(named(start, 1), named(start), stop, named(stop, 1), named(stop)),
        1,
      ],
      [
        'names no voice and the stop names another',
        over(named(start), start, named(stop, 3), stop),
        0,
      ],
    ])('is that of the newest one where it %s', (_, body, left) => {
      const { ends, lost } = spanOf(body)

      expect(ends).toEqual([place(3, 4), place(1, 2)])
      // A stop left with no hairpin to end is reported.
      expect(lost).toHaveLength(left)
    })

    test('is that of the older one where the voice of the newest stops it later', () => {
      const body = over(start, named(start), stop, named(stop))

      expect(spanOf(body)).toEqual({ ends: [place(1, 2), place(3, 4)], lost: [] })
    })

    test('is that of the newest of those that no later stop is for', () => {
      const body = over(start, named(start, 3), named(start), stop, stop, named(stop))

      expect(spanOf(body)).toEqual({ ends: [place(1, 1), place(3, 4), place(5, 4)], lost: [] })
    })
  })

  test('states its wording once where another voice restates the stop', () => {
    const [, start] = SPANS[0]
    const stop = direction(
      '<wedge type="stop"/><dynamics><other-dynamics>dim.</other-dynamics></dynamics>',
    )
    const { mnx } = convert(start + note() + stop + note() + back(2) + inSecond(note() + stop))
    const [measure] = mnx.parts[0]?.measures ?? []

    expect(measure?.dynamics).toMatchObject([{ type: 'gradual', suffix: 'dim.' }])
    expect(measure?.text).toBeUndefined()
  })

  test('is its own where two voices end a hairpin on different grace notes', () => {
    const [, start, stop] = SPANS[0]
    const first = start + note() + grace() + stop + grace() + note()
    const second = inSecond(start + note() + grace() + stop + note())

    expect(new Set(spanOf(first + back(2) + second).ends)).toEqual(
      new Set([place(1, 4, 2), place(1, 4, 1)]),
    )
  })

  // The voice with no grace notes restates the stop on the last grace note.
  test.each([
    ['A, D, C', [0, 1, 2]],
    ['A, C, D', [0, 2, 1]],
    ['D, A, C', [1, 0, 2]],
    ['D, C, A', [1, 2, 0]],
    ['C, A, D', [2, 0, 1]],
    ['C, D, A', [2, 1, 0]],
  ])('is the same in each order of three voices, in %s', (_, order) => {
    const [, start, stop] = SPANS[0]
    const inVoice = (body: string, voice: number) =>
      body.replaceAll('<voice>1<', `<voice>${String(voice)}<`)
    const voices = [
      inVoice(start + note() + grace() + stop + note(), 1),
      inVoice(start + note() + grace() + stop + grace() + note(), 2),
      inVoice(start + note() + stop + note(), 3),
    ]

    const { ends, lost } = spanOf(order.map((at) => voices[at]).join(back(2)))

    expect(ends).toHaveLength(2)
    expect(new Set(ends)).toEqual(new Set([place(1, 4, 1), place(1, 4, 2)]))
    expect(lost).toEqual([])
  })

  test('is the last one other voices state where the voice of the stop has none', () => {
    const voiced = (type: string) => direction(`<wedge type="${type}"/>`, '<voice>1</voice>')
    const inVoice = (body: string, voice: number) =>
      body.replaceAll('<voice>1<', `<voice>${String(voice)}<`)
    const [start, stop] = [voiced('crescendo'), voiced('stop')]
    const last = start + note() + grace() + stop + note()
    const first = start + note() + grace() + stop + grace() + note()
    const plain = inVoice(voiced('diminuendo') + note() + stop + note(), 3)

    for (const [one, other] of [
      [last, first],
      [first, last],
    ] as const) {
      const { mnx } = convert(plain + back(2) + one + back(2) + inVoice(other, 2))
      const ends = mnx.parts[0]?.measures[0]?.dynamics?.map(
        (mark) => mark.type === 'gradual' && [mark.wedgeType, mark.end.position],
      )

      expect(ends).toContainEqual(['decreasing', place(1, 4, 1)])
    }
  })

  test.each([
    ['number', ' number="2"', ''],
    ['staff', '', '<staff>2</staff>'],
  ])('is not that of a hairpin with another %s', (_, number, staff) => {
    const [, start, stop] = SPANS[0]
    const other = (type: string) => direction(`<wedge type="${type}"${number}/>`, staff)
    const body = start + note() + grace() + stop + note()

    expect(
      spanOf(other('diminuendo') + note(2, 2) + other('stop') + note(2, 2) + back(2) + body, 2)
        .ends,
    ).toEqual([place(1, 4), place(1, 4, 1)])
  })

  test('is the same whichever voice restates the hairpin first', () => {
    const [, start, stop] = SPANS[0]
    const graced = start + note() + grace() + stop + note()
    const plain = start + note(1, 2) + stop + note(1, 2)

    expect(spanOf(graced + back(2) + plain)).toEqual({ ends: [place(1, 4, 1)], lost: [] })
    expect(spanOf(plain + back(2) + graced)).toEqual({ ends: [place(1, 4, 1)], lost: [] })
  })
})

describe('a span over grace notes alone', () => {
  const [[, crescendo, stop], [, shift, shiftStop]] = SPANS
  /** Where each span of the first measure starts and ends. */
  const spans = (body: string, staves = 1) => {
    const { mnx, lost } = convert(body, staves)
    const { dynamics = [], ottavas = [] } = mnx.parts[0]?.measures[0] ?? {}
    return {
      spans: [...dynamics, ...ottavas].map((span) => [
        span.position,
        'end' in span && span.end.position,
      ]),
      lost,
    }
  }

  test.each(SPANS)('is kept, for %s', (_, start, end) => {
    expect(spans(start + grace() + grace() + end + note())).toEqual({
      spans: [[place(0, 1), place(0, 1, 1)]],
      lost: [],
    })
    expect(spans(note() + grace() + start + grace() + grace() + end + grace() + note())).toEqual({
      spans: [[place(1, 4, 3), place(1, 4, 2)]],
      lost: [],
    })
  })

  test('ends the hairpin already open where one that starts before the grace notes has a later stop', () => {
    const onStaff = (type: string) => direction(`<wedge type="${type}"/>`, '<staff>1</staff>')
    const { spans: found, lost } = spans(
      direction('<wedge type="crescendo"/>') +
        note() +
        onStaff('diminuendo') +
        grace() +
        onStaff('stop') +
        note() +
        onStaff('stop'),
      2,
    )

    expect(found).toEqual([
      [place(0, 1), place(1, 4, 1)],
      [place(1, 4), place(1, 2)],
    ])
    expect(lost).toEqual([])
  })

  // MNX ends an octave shift on the last note it covers, and a hairpin at a point.
  test.each([
    ['a hairpin at the note after it', crescendo, stop, 0],
    ['an octave shift on it', shift, shiftStop, 1],
  ])('ends %s where it covers one', (_, start, end, graceIndex) => {
    expect(spans(grace() + start + grace() + end + note())).toEqual({
      spans: [[place(0, 1, 1), place(0, 1, graceIndex)]],
      lost: [],
    })
    expect(spans(start + grace() + end + note()).spans).toEqual([
      [place(0, 1), place(0, 1, graceIndex)],
    ])
    expect(spans(start + grace() + end + grace() + note()).spans).toEqual([
      [place(0, 1), place(0, 1, graceIndex + 1)],
    ])
  })

  test.each(SPANS)('follows %s in each of two voices', (_, start, end) => {
    const body = start + note() + end + start + grace() + grace() + end + note()
    const { spans: found, lost } = spans(body + back(2) + inSecond(body))

    expect(found).toContainEqual([place(1, 4), place(1, 4, 1)])
    // An octave shift that a second voice ends again is reported.
    if (start === shift) return
    expect(found).toEqual([
      [place(0, 1), place(1, 4)],
      [place(1, 4), place(1, 4, 1)],
    ])
    expect(lost).toEqual([])
  })

  test('ends a hairpin from an earlier grace note on the one before a stop in another voice', () => {
    const start = grace() + crescendo + grace() + grace() + note()

    expect(spans(start + back(1) + inSecond(grace() + stop + note()))).toEqual({
      spans: [[place(0, 1, 2), place(0, 1, 1)]],
      lost: [],
    })
  })

  test('takes no second stop that another voice states', () => {
    const body = crescendo + grace() + grace() + stop + note()

    expect(spans(body + back(1) + inSecond(grace() + grace() + stop + note()))).toEqual({
      spans: [[place(0, 1), place(0, 1, 1)]],
      lost: [],
    })
  })

  test('takes no stop that restates one between the grace notes', () => {
    const { spans: found } = spans(
      crescendo +
        grace() +
        grace() +
        stop +
        crescendo +
        grace() +
        note() +
        note() +
        stop +
        back(2) +
        inSecond(grace() + stop + note() + note()),
    )

    expect(found).toEqual([
      [place(0, 1), place(0, 1, 2)],
      [place(0, 1, 1), place(1, 2)],
    ])
  })

  test.each([
    ['later in the measure', note() + note() + grace() + stop + note(), place(1, 2, 1)],
    [
      'at the same beat of the next measure',
      `${note()}</measure><measure number="2">${grace()}${stop}${note()}`,
      place(0, 1, 1),
    ],
  ])('ends a hairpin on the last grace note where that is %s', (_, rest, end) => {
    expect(spans(grace() + crescendo + grace() + rest)).toEqual({
      spans: [[place(0, 1, 1), end]],
      lost: [],
    })
  })

  test('is not ended by a stop at the barline before it', () => {
    const { mnx } = convert(
      `${note()}${grace()}${stop}</measure><measure number="2">${crescendo}${grace()}${note()}`,
    )

    expect(mnx.parts[0]?.measures.map(({ dynamics }) => dynamics)).toEqual([undefined, undefined])
  })

  test('takes no stop that restates the one before the grace notes', () => {
    const { spans: found } = spans(
      shift +
        note() +
        shiftStop +
        shift +
        grace() +
        note() +
        note() +
        shiftStop +
        back(3) +
        inSecond(note() + grace() + shiftStop + note() + note()),
    )

    expect(found).toContainEqual([place(1, 4), place(1, 2)])
  })

  test('takes no stop of a hairpin that names its staff only where it starts', () => {
    const { spans: found, lost } = spans(
      crescendo.replace('</direction>', '<staff>1</staff></direction>') +
        note() +
        crescendo +
        grace() +
        note() +
        note() +
        stop +
        back(3) +
        inSecond(note() + stop + note() + note()),
      2,
    )

    expect(found).toEqual([
      [place(0, 1), place(1, 4)],
      [place(1, 4), place(3, 4)],
    ])
    expect(lost).toEqual([])
  })

  test.each(SPANS)('follows %s that ends before them', (_, start, end) => {
    expect(
      spans(start + note() + end + start + grace() + grace() + end + note()).spans,
    ).toContainEqual([place(1, 4), place(1, 4, 1)])
    expect(spans(start + note() + end + start + grace() + grace() + end + note()).lost).toEqual([])
  })

  test.each(SPANS)('comes before %s on the note after them', (_, start, end) => {
    expect(spans(start + grace() + grace() + end + start + note() + note() + end)).toEqual({
      spans: [
        [place(0, 1), place(0, 1, 1)],
        [place(0, 1, 0), start === crescendo ? place(1, 2) : place(1, 4)],
      ],
      lost: [],
    })
  })

  test('is written once where two voices state it', () => {
    const body = crescendo + grace() + grace() + stop

    expect(spans(body + note() + back(1) + inSecond(body + note()))).toEqual({
      spans: [[place(0, 1), place(0, 1, 1)]],
      lost: [],
    })
  })

  test('is kept where an offset orders the ends at its point as written', () => {
    const moved = direction('<wedge type="stop" number="2"/>', '<offset>1</offset>')
    const other = direction('<wedge type="diminuendo" number="2"/>')

    expect(
      spans(other + crescendo + grace() + grace() + stop + moved + note() + note()).spans,
    ).toContainEqual([place(0, 1), place(0, 1, 1)])
  })

  test('is kept where a stop with no start follows', () => {
    expect(spans(crescendo + grace() + grace() + stop + note() + stop)).toEqual({
      spans: [[place(0, 1), place(0, 1, 1)]],
      lost: [['unclosed:spanner', 'wedge']],
    })
  })

  test('is reported once where its start has no meaning', () => {
    expect(spans(crescendo.replace('crescendo', 'swell') + grace() + stop + note())).toEqual({
      spans: [],
      lost: [['unresolved:attribute-value', 'wedge']],
    })
  })

  // The voice of the stop has no grace notes, so the stop is on the beat.
  test.each([
    ['a hairpin', crescendo, stop, 0],
    ['an octave shift', shift, shiftStop, 1],
  ])('is kept where another voice stops %s on the beat', (_, start, end, graceIndex) => {
    const other = inSecond(end + note())

    for (const [first, from] of [
      [start + grace() + note(), place(0, 1)],
      [start + grace() + grace() + note(), place(0, 1)],
      [grace() + start + grace() + note(), place(0, 1, 1)],
    ] as const) {
      const expected = { spans: [[from, place(0, 1, graceIndex)]], lost: [] }

      expect(spans(first + back(1) + other)).toEqual(expected)
      expect(spans(other + back(1) + first)).toEqual(expected)
    }
  })

  test('takes one stop on the beat where two other voices state it', () => {
    const [second, third] = [2, 3].map((voice) =>
      inSecond(stop + note() + note()).replaceAll('<voice>2<', `<voice>${String(voice)}<`),
    )
    const next = crescendo.replace('crescendo', 'diminuendo')
    const others = [second, third].join(back(2))

    expect(spans(crescendo + grace() + note() + note() + back(2) + others)).toEqual({
      spans: [[place(0, 1), place(0, 1, 0)]],
      lost: [],
    })
    expect(spans(crescendo + grace() + next + note() + stop + note() + back(2) + others)).toEqual({
      spans: [
        [place(0, 1), place(0, 1, 0)],
        [place(0, 1, 0), place(1, 4)],
      ],
      lost: [],
    })
  })

  test('leaves a hairpin over grace notes to its own stop where another voice restates the one before', () => {
    const first = crescendo + note() + stop + crescendo + grace() + note() + note() + stop
    const other = inSecond(note() + stop + note() + note())

    for (const body of [first + back(3) + other, other + back(3) + first]) {
      expect(spans(body)).toEqual({
        spans: [
          [place(0, 1), place(1, 4)],
          [place(1, 4), place(3, 4)],
        ],
        lost: [],
      })
    }
  })

  test.each([
    ['starts after them', grace() + crescendo + note() + back(1) + inSecond(stop + note())],
    ['stops before them', crescendo + stop + grace() + note()],
  ])('is reported where it %s', (_, body) => {
    expect(spans(body)).toEqual({ spans: [], lost: [['unclosed:spanner', 'wedge']] })
  })

  test('is reported where it covers none', () => {
    expect(spans(grace() + crescendo + stop + note())).toEqual({
      spans: [],
      lost: [['unclosed:spanner', 'wedge']],
    })
  })

  test('leaves a hairpin open that ends on a later note', () => {
    const { spans: found, lost } = spans(
      crescendo + note() + crescendo + grace() + stop + note() + note() + stop,
    )

    expect(found).toEqual([
      [place(0, 1), place(1, 4, 1)],
      [place(1, 4), place(3, 4)],
    ])
    expect(lost).toEqual([])
  })
})
