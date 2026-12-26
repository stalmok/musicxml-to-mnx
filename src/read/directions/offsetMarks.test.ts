// A direction whose <offset> carries its marks over a barline. An editor writes
// a mark at the end of one measure and draws it in the next, or the reverse.
// MNX states a mark in the measure it is drawn in.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { score } from '../../../tests/support/musicxml.js'

const QUARTER =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
  '<voice>1</voice><type>quarter</type></note>'
const BAR = QUARTER + QUARTER
const direction = (types: string, offset?: number, more = '') =>
  `<direction>${types
    .split('|')
    .map((type) => `<direction-type>${type}</direction-type>`)
    .join(
      '',
    )}${offset === undefined ? '' : `<offset>${String(offset)}</offset>`}${more}</direction>`
const P = '<dynamics><p/></dynamics>'
const F = '<dynamics><f/></dynamics>'
const words = (text: string) => `<words>${text}</words>`
const wedge = (type: string) => `<wedge type="${type}"/>`

/** Starts a measure that need not last its time signature. */
const PICKUP = '<measure number="0" implicit="yes">'

/** Converts measures of 2/4, in four divisions to the quarter note. */
const convert = (...measures: string[]) => convertOpening('<measure number="1">', ...measures)

/** The same, with the start tag of the first measure. */
const convertOpening = (first: string, ...measures: string[]) =>
  convertAll(
    ...measures.map((body, at): [string, string] => [
      at === 0 ? first : `<measure number="${String(at + 1)}">`,
      body,
    ]),
  )

/** The same, with the start tag of each measure. */
function convertAll(...measures: [string, string][]) {
  const { mnx, warnings } = convertValid(
    score(
      '<part id="P1">' +
        measures
          .map(
            ([start, body], at) =>
              start +
              (at === 0
                ? '<attributes><divisions>4</divisions>' +
                  '<time><beats>2</beats><beat-type>4</beat-type></time></attributes>'
                : '') +
              `${body}</measure>`,
          )
          .join('') +
        '</part>',
    ),
  )
  const part = mnx.parts[0]?.measures ?? []
  return {
    mnx,
    part,
    dynamics: part.map((measure) =>
      (measure.dynamics ?? []).map((mark) => [
        mark.type === 'gradual' ? mark.wedgeType : mark.value,
        mark.position.fraction.join('/'),
      ]),
    ),
    texts: part.map((measure) =>
      (measure.text ?? []).map(({ position }) => position?.fraction.join('/')),
    ),
    lost: warnings.map((w) => [w.code, w.element, w.context.measure]),
    messages: warnings.map(({ message }) => message),
  }
}

describe('a mark carried into another measure', () => {
  test('stands in the next one, counted from the barline', () => {
    const { dynamics, lost } = convert(BAR + direction(P, 2), BAR)

    expect(dynamics).toEqual([[], [['p', '1/8']]])
    expect(lost).toEqual([])
  })

  test('stands in the one after next', () => {
    const { texts, lost } = convert(BAR + direction(words('cresc.'), 12), BAR, BAR)

    expect(texts).toEqual([[], [], ['1/4']])
    expect(lost).toEqual([])
  })

  test('stays before the barline it reaches', () => {
    const { dynamics, lost } = convert(BAR + direction(P, 8), BAR, BAR)

    expect(dynamics).toEqual([[], [['p', '1/2']], []])
    expect(lost).toEqual([])
  })

  // A pickup is shorter than its time signature.
  test('stands in the one before, counted back from where that one ends', () => {
    const { dynamics, lost } = convertOpening(PICKUP, QUARTER, direction(P, -1) + BAR)

    expect(dynamics).toEqual([[['p', '3/16']], []])
    expect(lost).toEqual([['unrepresentable:attribute', 'measure', 1]])
  })

  test('stands in the one after a pickup, counted from where the pickup ends', () => {
    const { dynamics } = convertOpening(PICKUP, QUARTER + direction(P, 4), BAR)

    expect(dynamics).toEqual([[], [['p', '1/4']]])
  })

  test('stands in the one after a pickup to come', () => {
    const { dynamics } = convertAll(
      ['<measure number="1">', BAR + direction(P, 6)],
      [PICKUP, QUARTER],
      ['<measure number="2">', BAR],
    )

    expect(dynamics).toEqual([[], [], [['p', '1/8']]])
  })

  // The eighth notes are a triplet, inside a triplet of quarter notes that
  // starts on the same note. The pickup lasts a half note.
  test('stands in the one after a pickup of two tuplets that start on one note', () => {
    const three = (type: string) =>
      ['actual', 'normal']
        .map(
          (side, at) =>
            `<tuplet-${side}><tuplet-number>${String(3 - at)}</tuplet-number>` +
            `<tuplet-type>${type}</tuplet-type></tuplet-${side}>`,
        )
        .join('')
    const note = (type: string, tuplets = '', ratio = '') =>
      '<note><pitch><step>C</step><octave>4</octave></pitch>' +
      `<voice>1</voice><type>${type}</type>${ratio}<notations>${tuplets}</notations></note>`
    const { dynamics } = convertOpening(
      PICKUP,
      direction(P, 10) +
        note(
          'eighth',
          `<tuplet type="start" number="1">${three('quarter')}</tuplet>` +
            `<tuplet type="start" number="2">${three('eighth')}</tuplet>`,
          '<time-modification><actual-notes>9</actual-notes><normal-notes>4</normal-notes>' +
            '</time-modification>',
        ) +
        note('eighth') +
        note('eighth', '<tuplet type="stop" number="2"/>') +
        note('quarter') +
        note('quarter', '<tuplet type="stop" number="1"/>'),
      BAR,
    )

    expect(dynamics).toEqual([[], [['p', '1/8']]])
  })

  test('is the end of a hairpin written in a pickup', () => {
    const { part } = convertOpening(
      PICKUP,
      direction(wedge('crescendo')) + QUARTER + direction(wedge('stop'), 4),
      BAR,
    )

    expect(part[0]?.dynamics).toMatchObject([
      { type: 'gradual', end: { measure: 'm2', position: { fraction: [1, 4] } } },
    ])
  })

  test('stays in a pickup that another part fills', () => {
    const measures = (first: string) =>
      `${PICKUP}<attributes><divisions>4</divisions><time><beats>2</beats>` +
      `<beat-type>4</beat-type></time></attributes>${first}</measure>` +
      `<measure number="1">${BAR}</measure>`
    const { mnx } = convertValid(
      score(
        `<part id="P1">${measures(direction(P, 4))}</part>` +
          `<part id="P2">${measures(QUARTER)}</part>`,
      ),
    )

    expect(mnx.parts[0]?.measures.map(({ dynamics }) => dynamics?.length)).toEqual([1, undefined])
  })

  test('stays in a pickup whose first voice fills it past the second', () => {
    const second = QUARTER.replace('<voice>1</voice>', '<voice>2</voice>')
    const back = '<backup><duration>8</duration></backup>'
    const { dynamics } = convertOpening(
      PICKUP,
      QUARTER + QUARTER + back + second + direction(P, 4),
      BAR,
    )

    expect(dynamics).toEqual([[['p', '1/2']], []])
  })

  test('counts from the time signature where a measure rest follows the notes with no backup', () => {
    const rest = '<note><rest measure="yes"/><duration>8</duration><voice>2</voice></note>'
    const { dynamics } = convertOpening(PICKUP, direction(P, 12) + BAR + rest, BAR)

    expect(dynamics).toEqual([[], [['p', '1/4']]])
  })

  test('counts from the time signature of its own part', () => {
    const time = (beats: number) =>
      `<attributes><divisions>4</divisions><time><beats>${String(beats)}</beats>` +
      '<beat-type>4</beat-type></time></attributes>'
    const measures = (beats: number, more: string) =>
      `<measure number="1">${time(beats)}${QUARTER.repeat(beats)}${more}</measure>` +
      `<measure number="2">${QUARTER.repeat(beats)}</measure>`
    const { mnx } = convertValid(
      score(
        `<part id="P1">${measures(4, '')}</part>` +
          `<part id="P2">${measures(3, direction(P, 4))}</part>`,
      ),
    )

    expect(
      mnx.parts[1]?.measures.map(({ dynamics }) => dynamics?.map(({ position }) => position)),
    ).toEqual([undefined, [{ fraction: [1, 4] }]])
  })

  // The second rest writes the pickup a second time, so the pickup lasts a
  // quarter note with it or without it.
  test.each([
    ['once', ''],
    ['twice', '<note><rest/><duration>4</duration><voice>1</voice></note>'],
  ])('goes past a pickup that writes its multi-measure rest %s', (_, repeated) => {
    const multiRest =
      '<attributes><measure-style><multiple-rest>2</multiple-rest></measure-style></attributes>'
    const rest = '<note><rest/><duration>4</duration><voice>1</voice><type>quarter</type></note>'
    const { dynamics } = convertOpening(
      PICKUP,
      multiRest + direction(P, 6) + rest + repeated,
      '<note><rest measure="yes"/><duration>8</duration><voice>1</voice></note>',
    )

    expect(dynamics).toEqual([[], [['p', '1/8']]])
  })

  test('stays in a pickup that a part before the last fills', () => {
    const part = (id: string, body: string) =>
      `<part id="${id}">${PICKUP}<attributes><divisions>4</divisions><time><beats>2</beats>` +
      `<beat-type>4</beat-type></time></attributes>${body}</measure>` +
      `<measure number="1">${BAR}</measure></part>`
    const { mnx } = convertValid(score(part('P1', direction(P, 6) + BAR) + part('P2', QUARTER)))

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([{ position: { fraction: [3, 8] } }])
  })

  test('stays in an implicit measure that a rest fills', () => {
    const rest = '<note><rest measure="yes"/><voice>1</voice></note>'
    const { dynamics } = convertOpening(PICKUP, direction(P, 8) + rest, BAR)

    expect(dynamics).toEqual([[['p', '1/2']], []])
  })

  test('stands in the one before that', () => {
    const { dynamics, lost } = convert(BAR, BAR, direction(P, -12) + BAR)

    expect(dynamics).toEqual([[['p', '1/4']], [], []])
    expect(lost).toEqual([])
  })

  test('takes the tempo and the <sound> that echoes it along', () => {
    const { mnx, lost } = convert(
      BAR +
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute></metronome>',
          4,
          '<sound tempo="60"/>',
        ),
      BAR,
    )

    expect(
      mnx.global.measures.map(({ tempos }) => tempos?.map(({ location }) => location)),
    ).toEqual([undefined, [{ fraction: [1, 4] }]])
    expect(lost).toEqual([])
  })

  test('names the measure it is written in where a playback tempo is lost', () => {
    const { lost } = convert(BAR + direction(P, 4, '<sound tempo="60"/>'), BAR)

    expect(lost).toEqual([['unrepresentable:attribute', 'sound', 1]])
  })

  test('is the start of a hairpin, or its stop', () => {
    const { part, lost } = convert(
      BAR + direction(wedge('crescendo'), 2),
      BAR + direction(wedge('stop'), 4),
      BAR,
    )

    expect(part.map(({ dynamics }) => dynamics)).toMatchObject([
      undefined,
      [
        {
          type: 'gradual',
          position: { fraction: [1, 8] },
          end: { measure: 'm3', position: { fraction: [1, 4] } },
        },
      ],
      undefined,
    ])
    expect(lost).toEqual([])
  })

  test('is the stop of a hairpin carried back', () => {
    const { part, lost } = convert(
      direction(wedge('crescendo')) + BAR,
      direction(wedge('stop'), -4) + BAR,
    )

    expect(part[0]?.dynamics).toMatchObject([
      { type: 'gradual', end: { measure: 'm1', position: { fraction: [1, 4] } } },
    ])
    expect(lost).toEqual([])
  })

  test('keeps hairpins and dynamics in the order of the source', () => {
    const { dynamics } = convert(
      BAR + direction(P, 4) + direction(wedge('crescendo'), 4),
      direction(F) + direction(wedge('diminuendo')) + BAR + direction(wedge('stop')),
      direction('<dynamics><mf/></dynamics>', -4) + BAR + direction(wedge('stop')),
    )

    expect(dynamics[1]).toEqual([
      ['p', '1/4'],
      ['increasing', '1/4'],
      ['f', '0/1'],
      ['decreasing', '0/1'],
      ['mf', '1/4'],
    ])
  })

  test('is an end of an octave shift, which stays with its music', () => {
    const { part, lost } = convert(
      BAR + direction('<octave-shift type="down" size="8"/>', 4),
      BAR + direction('<octave-shift type="stop" size="8"/>', 4),
      BAR,
    )

    expect(part.map(({ ottavas }) => ottavas)).toMatchObject([
      [
        {
          position: { fraction: [1, 2] },
          end: { measure: 'm2', position: { fraction: [1, 4] } },
        },
      ],
      undefined,
      undefined,
    ])
    expect(lost).toEqual([])
  })

  test('is an end of a hairpin, which closes as the source writes it', () => {
    const back = convert(
      direction(wedge('crescendo')) + BAR,
      direction(wedge('stop')) +
        direction(wedge('diminuendo'), -1) +
        BAR +
        direction(wedge('stop')),
    )
    const on = convert(
      direction(wedge('crescendo')) + BAR + direction(wedge('stop'), 1),
      direction(wedge('diminuendo')) + BAR + direction(wedge('stop')),
    )
    const hairpins = ({ part }: typeof on) =>
      part.map(({ dynamics = [] }) =>
        dynamics.map((mark) =>
          mark.type === 'gradual'
            ? [
                mark.wedgeType,
                mark.position.fraction.join('/'),
                mark.end.measure,
                mark.end.position.fraction.join('/'),
              ]
            : [],
        ),
      )

    expect(hairpins(back)).toEqual([
      [
        ['increasing', '0/1', 'm2', '0/1'],
        ['decreasing', '7/16', 'm2', '1/2'],
      ],
      [],
    ])
    expect(hairpins(on)).toEqual([
      [['increasing', '0/1', 'm2', '1/16']],
      [['decreasing', '0/1', 'm2', '1/2']],
    ])
    expect([...back.lost, ...on.lost]).toEqual([])
  })

  // Both ends are written at one cursor, or one of them has an offset that
  // stays in its measure. The source writes them in the right order.
  test.each([
    [
      'at the start',
      [direction(wedge('crescendo')) + direction(wedge('stop'), 12) + BAR, BAR],
      [['increasing', 'm1 0/1', 'm2 1/4']],
    ],
    [
      'before the last note',
      [QUARTER + direction(wedge('crescendo')) + direction(wedge('stop'), 8) + QUARTER, BAR],
      [['increasing', 'm1 1/4', 'm2 1/4']],
    ],
    [
      'with an offset on both',
      [direction(wedge('crescendo'), 4) + direction(wedge('stop'), 12) + BAR, BAR],
      [['increasing', 'm1 1/4', 'm2 1/4']],
    ],
    [
      'twice',
      [
        QUARTER + direction(wedge('crescendo')) + direction(wedge('stop'), 6) + QUARTER,
        QUARTER + direction(wedge('diminuendo')) + direction(wedge('stop'), 6) + QUARTER,
        BAR,
      ],
      [
        ['increasing', 'm1 1/4', 'm2 1/8'],
        ['decreasing', 'm2 1/4', 'm3 1/8'],
      ],
    ],
    [
      'after the notes, with offsets back',
      [BAR, BAR + direction(wedge('crescendo'), -12) + direction(wedge('stop'), -4)],
      [['increasing', 'm1 1/4', 'm2 1/4']],
    ],
    [
      'with offsets back at two points',
      [BAR, QUARTER + direction(wedge('crescendo'), -6) + QUARTER + direction(wedge('stop'), -4)],
      [['increasing', 'm1 3/8', 'm2 1/4']],
    ],
  ])('is an end of a hairpin written %s', (_, measures, expected) => {
    const { part, lost } = convert(...measures)

    expect(
      part.flatMap(({ dynamics = [] }, index) =>
        dynamics.map((mark) =>
          mark.type === 'gradual'
            ? [
                mark.wedgeType,
                `m${String(index + 1)} ${mark.position.fraction.join('/')}`,
                `${mark.end.measure} ${mark.end.position.fraction.join('/')}`,
              ]
            : [],
        ),
      ),
    ).toEqual(expected)
    expect(lost).toEqual([])
  })

  test('is a hairpin end that offsets bring to the point of its start', () => {
    const { dynamics, lost } = convert(
      direction(wedge('crescendo'), 4) + BAR + direction(wedge('stop'), -4),
    )

    expect(dynamics).toEqual([[]])
    expect(lost).toEqual([['unclosed:spanner', 'wedge', 1]])
  })

  test('is a tempo another part disagrees with, reported where it is written', () => {
    const tempo = (bpm: number, offset?: number) =>
      direction(
        `<metronome><beat-unit>quarter</beat-unit><per-minute>${String(bpm)}</per-minute></metronome>`,
        offset,
      )
    const { lost } = convert(tempo(60) + BAR, tempo(80, -8) + BAR)

    expect(lost).toEqual([['inconsistent:tempo', 'metronome', 2]])
  })

  test('keeps its voice where the measure it reaches has another for the same point', () => {
    const inVoice = (voice: number) => `<voice>${String(voice)}</voice>`
    const second =
      '<backup><duration>8</duration></backup>' + BAR.replaceAll(inVoice(1), inVoice(2))
    const { part, lost } = convert(
      BAR + direction(P, 4, inVoice(1)),
      QUARTER + direction(F, undefined, inVoice(2)) + QUARTER + second,
    )

    expect(part[1]?.dynamics?.map(({ voice }) => voice)).toEqual(['1', '2'])
    expect(lost).toEqual([])
  })
})

describe('an offset that is not applied', () => {
  test.each([
    ['back over a new system', '<print new-system="yes"/>', '', -1],
    ['back over a new page', '<print new-page="yes"/>', '', -1],
    ['on over a new system', '', '<print new-system="yes"/>', 9],
  ])('is one carried %s', (_, second, third, offset) => {
    const { dynamics, lost } = convert(BAR, second + direction(P, offset) + BAR, third + BAR)

    expect(dynamics).toEqual([[], [['p', '0/1']], []])
    expect(lost).toEqual([['unrepresentable:element', 'offset', 2]])
  })

  test('is one carried over a <print> that breaks nothing', () => {
    const { dynamics, lost } = convert(
      BAR,
      `<print new-system="no" new-page="no"/>${direction(P, -1)}${BAR}`,
    )

    expect(dynamics).toEqual([[['p', '7/16']], []])
    expect(lost).toEqual([])
  })

  test('moves the start of an octave shift inside its measure', () => {
    const { part } = convert(
      direction('<octave-shift type="down" size="8"/>', 4) +
        BAR +
        direction('<octave-shift type="stop" size="8"/>'),
    )

    expect(part[0]?.ottavas?.[0]?.position.fraction).toEqual([1, 4])
  })

  test('is one on over a page the first measure opens, which breaks nothing', () => {
    const { dynamics, lost } = convert(`<print new-page="yes"/>${BAR}`, direction(P, -1) + BAR)

    expect(dynamics).toEqual([[['p', '7/16']], []])
    expect(lost).toEqual([])
  })

  test('is one of a rehearsal mark, which names its measure', () => {
    const { texts, lost } = convert(
      BAR,
      direction(`<rehearsal>A</rehearsal>|${words('a tempo')}`, -1) + BAR,
    )

    expect(texts).toEqual([[], ['0/1', '0/1']])
    expect(lost).toContainEqual(['unrepresentable:element', 'offset', 2])
  })

  test('is one of a rehearsal mark inside its measure, which moves', () => {
    const { texts } = convert(direction('<rehearsal>A</rehearsal>', 1) + BAR)

    expect(texts).toEqual([['1/16']])
  })

  test('is one past the last barline of the score', () => {
    const { texts, lost, messages } = convert(BAR, BAR + direction(words('attacca'), 2))

    expect(texts).toEqual([[], ['1/2']])
    expect(lost).toEqual([['unrepresentable:element', 'offset', 2]])
    expect(messages).toEqual([
      'An <offset> of 2 carries the mark past the end of the score, where MNX has no measure ' +
        'to state it in. The offset is not applied.',
    ])
  })

  // An editor can write an offset that has nothing to do with the mark.
  test.each([
    ['three measures on', [BAR + direction(P, 17), BAR, BAR, BAR], 0, 17],
    ['three measures back', [BAR, BAR, BAR, direction(P, -17) + BAR], 3, -17],
    ['before the start of the score', [direction(P, -1) + BAR], 0, -1],
  ])('is one %s', (_, measures, at, offset) => {
    const { dynamics, lost, messages } = convert(...measures)

    expect(dynamics.flatMap((marks, measure) => marks.map(() => measure))).toEqual([at])
    expect(lost).toEqual([['unresolved:element-value', 'offset', at + 1]])
    expect(messages).toEqual([
      `An <offset> of ${String(offset)} carries the mark more than 2 measures away, or before ` +
        'the start of the score. The offset is not applied.',
    ])
  })

  test('is one of a jump, which stays where the music leaves', () => {
    const { mnx, lost, messages } = convert(
      BAR + direction(words('D.C.'), 2, '<sound dacapo="yes"/>'),
      BAR,
    )

    expect(mnx.global.measures[0]?.jump).toMatchObject({ location: { fraction: [1, 2] } })
    expect(mnx.global.measures[1]).not.toHaveProperty('jump')
    expect(lost).toEqual([
      ['unrepresentable:jump-wording', 'words', 1],
      ['unrepresentable:element', 'offset', 1],
    ])
    expect(messages[1]).toBe(
      'An <offset> of 2 draws this mark in another measure than it takes effect in, and MNX ' +
        'states only where it takes effect. The mark stays in the measure it is written in.',
    )
  })

  test.each([
    ['segno', direction('<segno/>', -2), 'segno'],
    ['coda', direction('<coda/>', -2), 'coda'],
    ['Fine', direction(words('Fine'), -2, '<sound fine="yes"/>'), 'fine'],
  ] as const)('is one of a %s', (_, sign, mark) => {
    const { mnx, lost } = convert(BAR, sign + BAR)

    expect(mnx.global.measures.map((measure) => measure[mark]?.location)).toEqual([
      undefined,
      { fraction: [0, 1] },
    ])
    expect(lost).toContainEqual(['unrepresentable:element', 'offset', 2])
  })

  test('is one of a scordatura, which holds from where it is written', () => {
    const accords = [1, 2, 3]
      .map(
        (string) =>
          `<accord string="${String(string)}"><tuning-step>A</tuning-step>` +
          '<tuning-octave>4</tuning-octave></accord>',
      )
      .join('')
    const { part, lost } = convert(BAR, direction(`<scordatura>${accords}</scordatura>`, -2) + BAR)

    expect(part.map(({ stringConfigs }) => stringConfigs?.length)).toEqual([undefined, 1])
    expect(lost).toEqual([['unrepresentable:element', 'offset', 2]])
  })

  test('moves the marks beside a jump', () => {
    const { mnx, dynamics } = convert(BAR + direction(P, 2, '<sound dacapo="yes"/>'), BAR)

    expect(mnx.global.measures[0]).toHaveProperty('jump')
    expect(dynamics).toEqual([[], [['p', '1/8']]])
  })
})
