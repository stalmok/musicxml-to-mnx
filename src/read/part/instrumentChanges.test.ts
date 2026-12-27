// A player who changes instrument is one MusicXML part, with a new
// <transpose> or another <instrument> on its notes. MNX gives each instrument
// a part of its own, joins the parts with a performer, and draws them on one
// staff with staff changes.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import type { MNXDocument } from '../../index.js'

function transpose(diatonic: number, chromatic: number): string {
  return (
    `<transpose><diatonic>${String(diatonic)}</diatonic>` +
    `<chromatic>${String(chromatic)}</chromatic></transpose>`
  )
}
const CONCERT = transpose(0, 0)
const IN_B_FLAT = transpose(-1, -2)
const IN_F = transpose(-4, -7)
const key = (fifths: number) => `<key><fifths>${String(fifths)}</fifths></key>`
const attributes = (...body: string[]) => `<attributes>${body.join('')}</attributes>`

function note(step: string, { instrument, notations = '', staff = '' }: Partial<NoteDetails> = {}) {
  return (
    `<note><pitch><step>${step}</step><octave>5</octave></pitch><duration>4</duration>` +
    `${instrument === undefined ? '' : `<instrument id="${instrument}"/>`}<voice>1</voice>` +
    `<type>whole</type>${staff}${notations && `<notations>${notations}</notations>`}</note>`
  )
}
interface NoteDetails {
  instrument: string
  notations: string
  staff: string
}
const HALF = note('G').replace('<duration>4', '<duration>2').replace('whole', 'half')
/** Three quarters in the time of two, the first with the notations given. */
function triplet(notations = ''): string {
  const third = (body: string) =>
    '<note><pitch><step>G</step><octave>5</octave></pitch><duration>2</duration>' +
    '<voice>1</voice><type>quarter</type><time-modification><actual-notes>3</actual-notes>' +
    `<normal-notes>2</normal-notes></time-modification><notations>${body}</notations></note>`
  return (
    attributes('<divisions>3</divisions>') +
    third(`<tuplet type="start"/>${notations}`) +
    third('') +
    third('<tuplet type="stop"/>') +
    attributes('<divisions>1</divisions>')
  )
}
const REST = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>'

function setUp(id: string, name: string): string {
  return `<score-instrument id="${id}"><instrument-name>${name}</instrument-name></score-instrument>`
}

const partOf = (id: string, measures: readonly string[]) =>
  `<part id="${id}">` +
  measures
    .map(
      (body, index) =>
        `<measure number="${String(index + 1)}">` +
        `${index === 0 ? attributes('<divisions>1</divisions>') : ''}${body}</measure>`,
    )
    .join('') +
  '</part>'

function convertParts(list: string, ...parts: string[]) {
  const { mnx, warnings } = convertValid(
    `<score-partwise><part-list>${list}</part-list>${parts.join('')}</score-partwise>`,
  )
  return {
    mnx,
    losses: warnings.map(({ code, element, context }) => [code, element, context.measure]),
    messages: warnings.map(({ message }) => message),
    // What each part sounds in each measure, with a dash for a measure's rest.
    sounded: mnx.parts.map((part) =>
      part.measures
        .map(({ sequences }) =>
          sequences
            .flatMap(({ content, fullMeasure }) =>
              fullMeasure
                ? ['-']
                : content.flatMap((item) =>
                    'notes' in item
                      ? (item.notes ?? []).map(
                          ({ pitch }) => `${pitch.step}${String(pitch.octave)}`,
                        )
                      : [],
                  ),
            )
            .join('+'),
        )
        .join(' '),
    ),
  }
}

const FLUTE = '<score-part id="P1"><part-name>Flute 2</part-name></score-part>'
const convert = (...measures: string[]) => convertParts(FLUTE, partOf('P1', measures))

describe('a part that changes transposition at a barline', () => {
  test('is split into a part for each instrument', () => {
    const { mnx, sounded, losses } = convert(
      note('C'),
      attributes(IN_B_FLAT) + note('D'),
      note('E'),
    )

    expect(sounded).toEqual(['C5 - -', '- C5 D5'])
    expect(mnx.parts.map(({ id, transposition }) => [id, transposition])).toEqual([
      ['P1', undefined],
      ['p1', { interval: { staffDistance: 1, halfSteps: 2 } }],
    ])
    expect(losses).toEqual([])
  })

  test('joins the parts with a performer that states each change', () => {
    const { mnx } = convert(
      note('C'),
      attributes(IN_B_FLAT) + note('D'),
      attributes(CONCERT) + note('E'),
    )

    expect(mnx.performers).toEqual([
      {
        name: 'Flute 2',
        parts: ['P1', 'p1'],
        instrumentChanges: [
          { part: 'P1', location: { measure: 'm1', position: { fraction: [0, 1] } } },
          { part: 'p1', location: { measure: 'm2', position: { fraction: [0, 1] } } },
          { part: 'P1', location: { measure: 'm3', position: { fraction: [0, 1] } } },
        ],
      },
    ])
  })

  test('draws the parts on one staff', () => {
    const { mnx } = convert(
      note('C'),
      attributes(IN_B_FLAT) + note('D'),
      attributes(CONCERT) + note('E'),
    )

    expect(mnx.layouts).toEqual([
      {
        id: 'layout1',
        content: [
          {
            type: 'staff',
            id: 'layoutstaff1',
            labelRef: { ref: 'name', target: 'P1' },
            sources: [{ part: 'P1' }],
          },
        ],
      },
    ])
    expect(mnx.scores?.[0]).toMatchObject({
      layout: 'layout1',
      pages: [
        {
          systems: [
            {
              measure: 'm1',
              staffChanges: [
                {
                  staff: 'layoutstaff1',
                  start: { measure: 'm2', position: { fraction: [0, 1] } },
                  end: { measure: 'm3', position: { fraction: [0, 1] } },
                  sources: [{ part: 'p1' }],
                },
              ],
            },
          ],
        },
      ],
    })
  })

  test('states the staff change again in each system it runs into', () => {
    const { mnx } = convert(
      note('C'),
      attributes(IN_B_FLAT) + note('D'),
      '<print new-system="yes"/>' + note('E'),
      '<print new-page="yes"/>' + attributes(CONCERT) + note('F'),
    )
    const change = (measure: string) => ({
      staff: 'layoutstaff1',
      start: { measure, position: { fraction: [0, 1] } },
      sources: [{ part: 'p1' }],
    })

    expect(mnx.scores?.[0]?.pages).toEqual([
      {
        systems: [
          { measure: 'm1', staffChanges: [change('m2')] },
          { measure: 'm3', staffChanges: [change('m3')] },
        ],
      },
      { systems: [{ measure: 'm4' }] },
    ])
  })

  test('states no staff change in the systems before the change', () => {
    const { mnx } = convert(
      note('C'),
      '<print new-system="yes"/>' + note('D'),
      '<print new-system="yes"/>' + attributes(IN_B_FLAT) + note('E'),
    )

    expect(
      mnx.scores?.[0]?.pages?.[0]?.systems.map(({ measure, staffChanges }) => [
        measure,
        staffChanges?.map(({ start }) => start.measure),
      ]),
    ).toEqual([
      ['m1', undefined],
      ['m2', undefined],
      ['m3', ['m3']],
    ])
  })

  test('gives the performer the short name of the part', () => {
    const { mnx } = convertParts(
      '<score-part id="P1"><part-name>Flute 2</part-name>' +
        '<part-abbreviation>Fl. 2</part-abbreviation></score-part>',
      partOf('P1', [note('C'), attributes(IN_B_FLAT) + note('D')]),
    )

    expect(mnx.performers?.[0]?.shortName).toBe('Fl. 2')
  })

  test('changes each staff of a part of two staves', () => {
    const on = (staff: number) => ({ staff: `<staff>${String(staff)}</staff>` })
    const both =
      note('C', on(1)) +
      '<backup><duration>4</duration></backup>' +
      note('E', on(2)).replace('<voice>1', '<voice>2')
    const { mnx, sounded, losses } = convert(
      attributes('<staves>2</staves>') + both,
      attributes(IN_B_FLAT) + both,
    )

    expect(sounded).toEqual(['C5+E5 -+-', '-+- B4+D5'])
    expect(mnx.parts.map(({ staves }) => staves)).toEqual([2, 2])
    expect(mnx.parts[1]?.measures[0]?.sequences.map(({ staff }) => staff)).toEqual([1, 2])
    expect(
      mnx.scores?.[0]?.pages?.[0]?.systems[0]?.staffChanges?.map(({ staff, sources }) => [
        staff,
        sources,
      ]),
    ).toEqual([
      ['layoutstaff1', [{ part: 'p1', staff: 1 }]],
      ['layoutstaff2', [{ part: 'p1', staff: 2 }]],
    ])
    expect(losses).toEqual([])
  })

  test('keeps its place among the other parts and their groups', () => {
    const { mnx, losses } = convertParts(
      '<part-group number="1" type="start"><group-symbol>bracket</group-symbol></part-group>' +
        FLUTE +
        '<score-part id="p1"><part-name>Oboe</part-name></score-part>' +
        '<part-group number="1" type="stop"/>',
      partOf('P1', [note('C'), attributes(IN_B_FLAT) + note('D')]),
      partOf('p1', [note('C'), note('D')]),
    )

    expect(mnx.parts.map(({ id, name }) => [id, name])).toEqual([
      ['P1', 'Flute 2'],
      ['p2', 'Flute 2'],
      ['p1', 'Oboe'],
    ])
    expect(mnx.layouts?.[0]?.content).toMatchObject([
      { type: 'group', content: [{ sources: [{ part: 'P1' }] }, { sources: [{ part: 'p1' }] }] },
    ])
    expect(losses).toEqual([])
  })

  test('gives each part the clefs, and the dynamics and texts to the part that plays', () => {
    const forte =
      '<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>'
    const words = '<direction><direction-type><words>solo</words></direction-type></direction>'
    const { mnx } = convert(
      attributes('<clef><sign>G</sign><line>2</line></clef>') + forte + note('C'),
      attributes(IN_B_FLAT) + words + note('D'),
    )

    expect(
      mnx.parts.map(({ measures }) =>
        measures.map(({ clefs, dynamics, text }) => [
          clefs?.length ?? 0,
          dynamics?.length ?? 0,
          text?.length ?? 0,
        ]),
      ),
    ).toEqual([
      [
        [1, 1, 0],
        [0, 0, 0],
      ],
      [
        [1, 0, 0],
        [0, 0, 1],
      ],
    ])
  })

  test('changes at the barline before a measure that rests before its first note', () => {
    const { mnx, sounded, losses } = convert(
      note('C'),
      '<note><rest/><duration>2</duration><voice>1</voice><type>half</type></note>' +
        attributes(IN_B_FLAT) +
        HALF,
    )

    expect(sounded).toEqual(['C5 -', '- F5'])
    expect(mnx.performers?.[0]?.instrumentChanges?.[1]?.location.measure).toBe('m2')
    expect(losses).toEqual([])
  })

  // The next instrument is picked up in the rests before it plays.
  test('changes where the <transpose> stands, in the rests before the first note', () => {
    const { mnx, sounded } = convert(note('C'), REST, attributes(IN_B_FLAT) + REST, note('D'))

    expect(sounded).toEqual(['C5 - - -', '- - - C5'])
    expect(mnx.performers?.[0]?.instrumentChanges?.[1]?.location.measure).toBe('m3')
  })

  test('changes after a measure that rests before its <transpose>', () => {
    const { mnx, losses } = convert(
      attributes(key(0)) + note('C'),
      REST + attributes(IN_B_FLAT),
      attributes(key(2)) + note('D'),
    )

    expect(mnx.performers?.[0]?.instrumentChanges?.map(({ location }) => location.measure)).toEqual(
      ['m1', 'm3'],
    )
    expect(losses).toEqual([])
  })

  test('is split where nothing is written after the last change', () => {
    const { sounded, losses } = convert(note('C'), attributes(IN_B_FLAT))

    expect(sounded).toHaveLength(2)
    expect(losses).toEqual([])
  })

  test('is split where a tie stays on one instrument', () => {
    const { sounded, losses } = convert(
      note('C', { notations: '<tied type="start"/>' }),
      note('C', { notations: '<tied type="stop"/>' }),
      attributes(IN_B_FLAT) + note('D'),
    )

    expect(sounded).toEqual(['C5 C5 -', '- - C5'])
    expect(losses).toEqual([])
  })

  test('is split where a measure repeat stays on one instrument', () => {
    const { mnx, losses } = convert(
      note('C'),
      attributes('<measure-style><measure-repeat type="start">1</measure-repeat></measure-style>') +
        REST,
      attributes(IN_B_FLAT, '<measure-style><measure-repeat type="stop"/></measure-style>') +
        note('D'),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([])
  })

  test('states no staff in the resting measures of a part with one', () => {
    const { mnx } = convert(note('C'), attributes(IN_B_FLAT) + note('D'))

    expect(mnx.parts[1]?.measures[0]?.sequences).toStrictEqual([{ content: [], fullMeasure: {} }])
  })

  test('is split where the last instrument only rests', () => {
    const { mnx, losses } = convert(note('C'), attributes(IN_B_FLAT) + REST)

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([])
  })

  test('plays a rest between two instruments on the one before it', () => {
    const { mnx } = convertParts(
      `<score-part id="P1"><part-name>Reed</part-name>${setUp('I1', 'Oboe')}` +
        `${setUp('I2', 'Musette')}</score-part>`,
      partOf('P1', [note('C', { instrument: 'I1' }), REST, note('D', { instrument: 'I2' }), REST]),
    )

    expect(
      mnx.performers?.[0]?.instrumentChanges?.map(({ part, location }) => [part, location.measure]),
    ).toEqual([
      ['P1', 'm1'],
      ['p1', 'm3'],
    ])
  })

  test('gives the kit to the part that strikes it', () => {
    const struck =
      '<note><unpitched><display-step>C</display-step><display-octave>5</display-octave>' +
      '</unpitched><duration>4</duration><voice>1</voice><type>whole</type></note>'
    const { mnx, sounded } = convert(
      attributes('<clef><sign>G</sign><line>2</line></clef>') + note('C'),
      attributes(IN_B_FLAT) +
        struck.replace('4</duration>', '2</duration>').replace('whole', 'half') +
        HALF,
    )

    expect(sounded).toEqual(['C5 -', '- F5'])
    expect(mnx.parts.map(({ kit }) => Object.keys(kit ?? {}).length)).toEqual([0, 1])
  })

  test('gives the kit to the part that strikes it in a tuplet', () => {
    const struck = triplet().replaceAll(
      /<pitch>.*?<\/pitch>/g,
      '<unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched>',
    )
    const { mnx } = convert(note('C'), attributes(IN_B_FLAT) + HALF + struck)

    expect(mnx.parts.map(({ kit }) => Object.keys(kit ?? {}).length)).toEqual([0, 1])
  })
})

describe('the key of a part that changes instrument', () => {
  test('is the one the music sounds in, written for each instrument', () => {
    const { mnx, losses } = convert(
      attributes(key(0)) + note('C'),
      attributes(key(2), IN_B_FLAT) + note('D'),
    )

    expect(mnx.global.measures.map((measure) => measure.key?.fifths)).toEqual([0, 0])
    expect(losses).toEqual([])
  })

  test('may change with the instrument', () => {
    const { mnx, losses } = convert(
      attributes(key(0)) + note('C'),
      attributes(key(4), IN_B_FLAT) + note('D'),
    )

    expect(mnx.global.measures.map((measure) => measure.key?.fifths)).toEqual([0, 2])
    expect(losses).toEqual([])
  })

  // The source draws no sharps for the clarinet, which sound two flats. MNX
  // draws the two sharps that sound the score's key.
  test('is reported where the source keeps the signature it wrote before', () => {
    const { losses } = convert(attributes(key(0)) + note('C'), attributes(IN_B_FLAT) + note('D'))

    expect(losses).toEqual([['unrepresentable:cross-part-key', 'key', 2]])
  })

  // Two sharps on the clarinet sound as C major, and on the flute as D major.
  test('is reported where the first instrument returns and keeps the signature of the second', () => {
    const { losses } = convert(
      attributes(key(0)) + note('C'),
      attributes(key(2), IN_B_FLAT) + note('D'),
      attributes(CONCERT) + note('E'),
    )

    expect(losses).toEqual([['unrepresentable:cross-part-key', 'key', 3]])
  })

  // The notes of each instrument are spelled by its own flip point.
  test('leaves the spelling of an instrument that does not flip', () => {
    const { mnx } = convertParts(
      FLUTE + '<score-part id="P2"><part-name>Oboe</part-name></score-part>',
      partOf('P1', [
        attributes(key(-5), IN_B_FLAT) + note('D'),
        attributes(key(5), CONCERT) + note('B'),
      ]),
      partOf('P2', [attributes(key(5)) + note('B'), note('B')]),
    )

    expect(mnx.parts[1]?.measures[1]?.sequences[0]?.content).toMatchObject([
      { notes: [{ pitch: { step: 'B', octave: 5 } }] },
    ])
    expect(JSON.stringify(mnx.parts[1])).not.toContain('diatonicDelta')
  })

  test('is reported where another part has the key too', () => {
    const { losses } = convertParts(
      FLUTE + '<score-part id="P2"><part-name>Oboe</part-name></score-part>',
      partOf('P1', [attributes(key(0)) + note('C'), attributes(IN_B_FLAT) + note('D')]),
      partOf('P2', [attributes(key(0)) + note('C'), note('D')]),
    )

    expect(losses).toEqual([['unrepresentable:cross-part-key', 'key', 2]])
  })

  test('is reported once where the new instrument reads at the same pitch', () => {
    const { losses } = convertParts(
      FLUTE +
        `<score-part id="P2"><part-name>Oboe</part-name>${setUp('I1', 'Oboe')}` +
        `${setUp('I2', 'Oboe d’amore')}</score-part>`,
      partOf('P1', [attributes(key(0)) + note('C'), note('D')]),
      partOf('P2', [
        attributes(key(1)) + note('C', { instrument: 'I1' }),
        note('D', { instrument: 'I2' }),
      ]),
    )

    expect(losses).toEqual([['unrepresentable:cross-part-key', 'key', 1]])
  })

  // B major is written for a B-flat instrument in D-flat major, five flats.
  test('is the one the part writes while it sounds as written, before a part that transposes', () => {
    const { mnx, losses } = convertParts(
      FLUTE + '<score-part id="P2"><part-name>Flute 1</part-name></score-part>',
      partOf('P1', [attributes(key(-5), IN_B_FLAT) + note('D'), note('D')]),
      partOf('P2', [attributes(key(5)) + note('B'), attributes(key(-5), IN_B_FLAT) + note('D')]),
    )

    expect(mnx.global.measures[0]?.key?.fifths).toBe(5)
    expect(mnx.parts[0]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(losses.filter(([, , measure]) => measure === 1)).toEqual([])
  })

  test('is not reported where the new signature stands at the end of the measure before', () => {
    const { mnx, losses } = convert(
      attributes(key(0)) + note('C') + attributes(key(2), IN_B_FLAT),
      note('D'),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([])
  })

  // Five sharps are written for a B-flat instrument as five flats.
  test('flips for the instrument that writes the enharmonic signature', () => {
    const { mnx, losses } = convertParts(
      FLUTE + '<score-part id="P2"><part-name>Oboe</part-name></score-part>',
      partOf('P1', [attributes(key(5)) + note('B'), attributes(key(-5), IN_B_FLAT) + note('D')]),
      partOf('P2', [attributes(key(5)) + note('B'), note('B')]),
    )

    expect(mnx.parts.map(({ transposition }) => transposition?.keyFifthsFlipAt)).toEqual([
      undefined,
      7,
      undefined,
    ])
    expect(mnx.global.measures.map((measure) => measure.key?.fifths)).toEqual([5, 5])
    expect(losses).toEqual([])
  })
})

describe('a part whose notes name another <instrument>', () => {
  const DOUBLING =
    `<score-part id="P1"><part-name>Reed 1</part-name>${setUp('I1', 'Oboe')}` +
    `${setUp('I2', 'Cor Anglais')}${setUp('I3', 'Oboe')}</score-part>`
  const change = (id: string) =>
    `<sound><instrument-change><score-instrument id="${id}"/></instrument-change></sound>`

  test('is split, and each part takes the name of its instrument after the first', () => {
    const { mnx, sounded, losses } = convertParts(
      DOUBLING,
      partOf('P1', [
        attributes('<instruments>2</instruments>') + note('C', { instrument: 'I1' }),
        change('I2') + attributes(IN_F) + note('D', { instrument: 'I2' }),
      ]),
    )

    expect(sounded).toEqual(['C5 -', '- G4'])
    expect(mnx.parts.map(({ name }) => name)).toEqual(['Reed 1', 'Cor Anglais'])
    expect(mnx.performers?.[0]?.name).toBe('Reed 1')
    expect(losses).toEqual([])
  })

  test('reports its instruments in the order the source writes them', () => {
    const { losses } = convertParts(
      DOUBLING,
      partOf('P1', [
        note('C', { instrument: 'I1' }),
        '<sound><midi-instrument id="I3"/><instrument-change id="I3"/></sound>' +
          note('D', { instrument: 'I2' }),
      ]),
    )

    expect(losses.map(([, element]) => element)).toEqual(['midi-instrument', 'instrument-change'])
  })

  test('is split where the transposition stays the same', () => {
    const { sounded, losses } = convertParts(
      DOUBLING,
      partOf('P1', [
        note('C', { instrument: 'I1' }),
        `<direction><direction-type><words>To Cor</words></direction-type>${change('I2')}</direction>` +
          note('D', { instrument: 'I2' }),
      ]),
    )

    expect(sounded).toEqual(['C5 -', '- D5'])
    expect(losses).toEqual([])
  })

  test('reports the sound its <instrument-change> gives the instrument', () => {
    const sound = '<instrument-sound>wind.reed.english-horn</instrument-sound>'
    const played = (body: string) =>
      convertParts(
        DOUBLING,
        partOf('P1', [
          note('C', { instrument: 'I1' }),
          `<sound>${body}</sound>` + note('D', { instrument: 'I2' }),
        ]),
      ).losses
    const lost = [['unrepresentable:element', 'instrument-sound', 2]]

    expect(played(`<instrument-change id="I2">${sound}</instrument-change>`)).toEqual(lost)
    expect(
      played(
        '<instrument-change><score-instrument id="I2"><instrument-name>Cor Anglais' +
          `</instrument-name>${sound}</score-instrument></instrument-change>`,
      ),
    ).toEqual(lost)
  })

  test.each([
    ['an <instrument-change> to an instrument no note names', change('I3'), 'instrument-change'],
    [
      'an <instrument-change> that names no instrument',
      '<sound><instrument-change/></sound>',
      'instrument-change',
    ],
    ['more <instruments> than it plays', attributes('<instruments>3</instruments>'), 'instruments'],
  ])('reports %s', (_, body, element) => {
    const { mnx, losses } = convertParts(
      DOUBLING,
      partOf('P1', [note('C', { instrument: 'I1' }), body + note('D', { instrument: 'I2' })]),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([['unsupported:element', element, 2]])
  })

  test('reports an <instrument-change> where the notes name no <instrument>', () => {
    const { mnx, losses } = convertParts(
      DOUBLING,
      partOf('P1', [note('C'), change('I2') + attributes(IN_F) + note('D')]),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([['unsupported:element', 'instrument-change', 2]])
  })

  // Editors set up an instrument again each time the player returns to it.
  test('goes back to the part of an instrument with the same name', () => {
    const { mnx, sounded, losses } = convertParts(
      DOUBLING,
      partOf('P1', [
        attributes('<instruments>3</instruments>') + note('C', { instrument: 'I1' }),
        note('D', { instrument: 'I2' }),
        note('E', { instrument: 'I3' }),
      ]),
    )

    expect(losses).toEqual([])
    expect(sounded).toEqual(['C5 - E5', '- D5 -'])
    expect(mnx.performers?.[0]?.instrumentChanges?.map(({ part }) => part)).toEqual([
      'P1',
      'p1',
      'P1',
    ])
  })

  test('stays with its instrument through notes that name none', () => {
    const { mnx, losses } = convertParts(
      DOUBLING,
      partOf('P1', [note('C', { instrument: 'I1' }), note('D')]),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses).toEqual([['unsupported:element', 'instrument', 1]])
  })

  test('gives the notes before the first <instrument> to that instrument', () => {
    const { sounded, losses } = convertParts(
      DOUBLING,
      partOf('P1', [note('C'), note('D', { instrument: 'I1' }), note('E', { instrument: 'I2' })]),
    )

    expect(sounded).toEqual(['C5 D5 -', '- - E5'])
    expect(losses).toEqual([])
  })

  test('is not split where the notes name one instrument', () => {
    const { mnx, losses } = convertParts(
      DOUBLING,
      partOf('P1', [
        attributes('<instruments>2</instruments>') + note('C', { instrument: 'I1' }),
        change('I2') + REST,
      ]),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(mnx.performers).toBeUndefined()
    expect(losses).toEqual([
      ['unsupported:element', 'instruments', 1],
      ['unsupported:element', 'instrument', 1],
      ['unsupported:element', 'instrument-change', 2],
    ])
  })

  test('is not split where two instruments play at once', () => {
    const { mnx, losses } = convertParts(
      DOUBLING,
      partOf('P1', [
        note('C', { instrument: 'I1' }) +
          note('E', { instrument: 'I2' }).replace('<note>', '<note><chord/>'),
        note('D', { instrument: 'I2' }),
      ]),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses).toEqual([
      ['unsupported:element', 'instrument', 1],
      ['unsupported:element', 'instrument', 1],
      ['unsupported:element', 'instrument', 2],
    ])
  })

  // The transposition still tells the instruments apart.
  test('is split by its transposition where two instruments play at once', () => {
    const { mnx, losses } = convertParts(
      DOUBLING,
      partOf('P1', [
        note('C', { instrument: 'I1' }) +
          note('E', { instrument: 'I2' }).replace('<note>', '<note><chord/>'),
        attributes(IN_F) + note('D', { instrument: 'I2' }),
      ]),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toHaveLength(3)
  })
})

const inVoice = (voice: number, body: string) =>
  body.replaceAll('<voice>1</voice>', `<voice>${String(voice)}</voice>`)
const GRACE = note('D').replace('<note>', '<note><grace/>').replace('<duration>4</duration>', '')
const QUARTER = HALF.replace('<duration>2', '<duration>1').replace('half', 'quarter')
const wedge = (type: string) => direction(`<wedge type="${type}"/>`)
const direction = (type: string) =>
  `<direction><direction-type>${type}</direction-type></direction>`

describe('a part that changes instrument inside a measure', () => {
  const content = (mnx: MNXDocument, part: number, measure = 0) =>
    mnx.parts[part]?.measures[measure]?.sequences.map((sequence) =>
      sequence.content.map((item) =>
        item.type === 'space'
          ? `space ${item.duration.join('/')}`
          : 'notes' in item
            ? (item.notes ?? []).map(({ pitch }) => pitch.step + String(pitch.octave)).join('+')
            : (item.type ?? 'rest'),
      ),
    )
  const at = (measure: string, ...fraction: number[]) => ({ measure, position: { fraction } })

  test('is split where the second instrument starts', () => {
    const { mnx, losses } = convert(HALF + attributes(IN_B_FLAT) + HALF, note('D'))

    expect(content(mnx, 0)).toEqual([['G5']])
    expect(content(mnx, 1)).toEqual([['space 1/2', 'F5']])
    expect(mnx.performers?.[0]?.instrumentChanges).toEqual([
      { part: 'P1', location: at('m1', 0, 1) },
      { part: 'p1', location: at('m1', 1, 2) },
    ])
    expect(losses).toEqual([])
  })

  test('draws the staff of each instrument from where it starts', () => {
    const { mnx } = convert(
      QUARTER + attributes(IN_B_FLAT) + HALF + attributes(CONCERT) + QUARTER,
      attributes(IN_B_FLAT) + HALF + attributes(CONCERT) + HALF,
      '<print new-system="yes"/>' + attributes(IN_B_FLAT) + note('C'),
    )

    expect(content(mnx, 0)).toEqual([['G5', 'space 1/2', 'G5']])
    expect(
      mnx.scores?.[0]?.pages?.[0]?.systems.map(({ staffChanges }) =>
        staffChanges?.map(({ start, end }) => [start, end]),
      ),
    ).toEqual([
      [
        [at('m1', 1, 4), at('m1', 3, 4)],
        [at('m2', 0, 1), at('m2', 1, 2)],
      ],
      [[at('m3', 0, 1), undefined]],
    ])
  })

  test('ends the staff change in the system of the next change', () => {
    const { mnx } = convert(
      HALF + attributes(IN_B_FLAT) + HALF,
      '<print new-system="yes"/>' + HALF + attributes(CONCERT) + HALF,
      '<print new-system="yes"/>' + note('C'),
    )

    expect(
      mnx.scores?.[0]?.pages?.[0]?.systems.map(({ staffChanges }) =>
        staffChanges?.map(({ start, end }) => [start, end]),
      ),
    ).toEqual([[[at('m1', 1, 2), undefined]], [[at('m2', 0, 1), at('m2', 1, 2)]], undefined])
  })

  test('is split by the <instrument> of its notes', () => {
    const list =
      `<score-part id="P1"><part-name>Pit</part-name>${setUp('I1', 'Flute')}` +
      `${setUp('I2', 'Triangle')}</score-part>`
    const on = (instrument: string) =>
      HALF.replace('<voice>', `<instrument id="${instrument}"/><voice>`)
    const { mnx, losses } = convertParts(list, partOf('P1', [on('I1') + on('I2')]))

    expect(mnx.parts.map(({ name }) => name)).toEqual(['Pit', 'Triangle'])
    expect(losses).toEqual([])
  })

  test('divides every voice, and gives each rest to the instrument playing there', () => {
    const rest = (voice: number, value: string, duration: number) =>
      `<note><rest/><duration>${String(duration)}</duration><voice>${String(voice)}</voice>` +
      `<type>${value}</type></note>`
    const { mnx, losses } = convert(
      HALF +
        attributes(IN_B_FLAT) +
        HALF +
        '<backup><duration>4</duration></backup>' +
        rest(2, 'quarter', 1) +
        attributes(CONCERT) +
        inVoice(2, QUARTER) +
        attributes(IN_B_FLAT) +
        rest(2, 'quarter', 1) +
        inVoice(2, QUARTER),
    )

    expect(content(mnx, 0)).toEqual([['G5'], ['rest', 'G5']])
    expect(content(mnx, 1)).toEqual([
      ['space 1/2', 'F5'],
      ['space 1/2', 'rest', 'F5'],
    ])
    expect(losses).toEqual([])
  })

  test('keeps a voice that rests the measure in the first part alone', () => {
    const { mnx } = convert(
      HALF +
        attributes(IN_B_FLAT) +
        HALF +
        '<backup><duration>4</duration></backup>' +
        inVoice(2, REST),
    )

    expect(
      mnx.parts.map(({ measures }) =>
        measures[0]?.sequences.map(({ fullMeasure }) => !!fullMeasure),
      ),
    ).toEqual([[false, true], [false]])
  })

  test('keeps the hidden rests that end a measure played on one instrument', () => {
    const { mnx, losses } = convert(
      HALF +
        HALF.replace('<note>', '<note print-object="no">').replace(/<pitch>.*<\/pitch>/, '<rest/>'),
      attributes(IN_B_FLAT) + note('D'),
    )

    expect(content(mnx, 0)).toEqual([['G5', 'space 1/2']])
    expect(losses).toEqual([])
  })

  test('gives the grace notes before a note to its instrument', () => {
    const { mnx, losses } = convert(HALF + attributes(IN_B_FLAT) + GRACE + HALF)

    expect(content(mnx, 0)).toEqual([['G5']])
    expect(content(mnx, 1)).toEqual([['space 1/2', 'grace', 'F5']])
    expect(mnx.performers?.[0]?.instrumentChanges?.[1].location).toEqual(at('m1', 1, 2))
    expect(losses).toEqual([])
  })

  // A position without a grace index stands before every grace note there.
  test('changes after the grace notes that end the first instrument', () => {
    const { mnx, losses } = convert(HALF + GRACE + attributes(IN_B_FLAT) + HALF)

    expect(content(mnx, 0)).toEqual([['G5', 'grace']])
    expect(mnx.performers?.[0]?.instrumentChanges?.[1].location).toEqual({
      measure: 'm1',
      position: { fraction: [1, 2], graceIndex: 0 },
    })
    expect(losses).toEqual([])
  })

  test('changes after the grace note that ends a tuplet of the first instrument', () => {
    const stop = '<notations><tuplet type="stop"/></notations>'
    const { mnx, losses } = convert(
      triplet().replace(stop, '') +
        GRACE.replace('</note>', `${stop}</note>`) +
        attributes(IN_B_FLAT) +
        HALF,
    )

    expect(mnx.performers?.[0]?.instrumentChanges?.[1].location).toEqual({
      measure: 'm1',
      position: { fraction: [1, 2], graceIndex: 0 },
    })
    expect(losses).toEqual([])
  })

  test('gives each mark to the instrument playing where it stands', () => {
    const { mnx } = convert(
      direction('<dynamics><p/></dynamics>') +
        HALF +
        attributes(IN_B_FLAT) +
        direction('<dynamics><f/></dynamics>') +
        direction('<words>picc.</words>') +
        HALF.replace('</note>', '<notations><arpeggiate/></notations></note>') +
        HALF.replace('<note>', '<note><chord/>')
          .replace('G', 'B')
          .replace('</note>', '<notations><arpeggiate/></notations></note>'),
    )

    const marks = mnx.parts.map(({ measures }) => measures[0])
    expect(
      marks.map((one) => one?.dynamics?.map((mark) => mark.type === 'immediate' && mark.value)),
    ).toEqual([['p'], ['f']])
    expect(marks.map((one) => one?.text?.length)).toEqual([undefined, 1])
    expect(marks.map((one) => one?.arpeggios?.length)).toEqual([undefined, 1])
  })

  test('is split where two staves change together', () => {
    const on = (staff: number, body: string) =>
      body.replaceAll('</type>', `</type><staff>${String(staff)}</staff>`)
    const { mnx, losses } = convert(
      attributes('<staves>2</staves>') +
        on(1, HALF) +
        attributes(IN_B_FLAT) +
        on(1, HALF) +
        '<backup><duration>4</duration></backup>' +
        attributes(CONCERT) +
        on(2, inVoice(2, HALF)) +
        attributes(IN_B_FLAT) +
        on(2, inVoice(2, HALF)),
    )

    expect(content(mnx, 1)).toEqual([
      ['space 1/2', 'F5'],
      ['space 1/2', 'F5'],
    ])
    expect(losses).toEqual([])
  })

  test('rests a third instrument while the others share a measure', () => {
    const { mnx, sounded } = convert(
      HALF + attributes(IN_B_FLAT) + HALF,
      attributes(IN_F) + note('G'),
    )

    expect(mnx.parts).toHaveLength(3)
    expect(sounded).toEqual(['G5 -', 'F5 -', '- C5'])
  })

  const strike = (type: string, body: string) =>
    '<note><unpitched><display-step>C</display-step><display-octave>5</display-octave>' +
    `</unpitched>${body}<voice>2</voice><type>${type}</type></note>`
  const PERCUSSION = attributes('<clef><sign>percussion</sign></clef>')

  test('changes at the pitched note where a kit note is written before it', () => {
    const drum = strike('half', '<duration>2</duration>')
    const { mnx, losses } = convert(
      PERCUSSION +
        drum +
        drum +
        '<backup><duration>4</duration></backup>' +
        HALF +
        attributes(IN_B_FLAT) +
        HALF,
    )

    expect(mnx.performers?.[0]?.instrumentChanges?.[1].location).toEqual(at('m1', 1, 2))
    expect(losses).toEqual([])
  })

  test('changes before a grace note of the kit that opens a measure', () => {
    const { mnx, losses } = convert(
      PERCUSSION + note('C'),
      attributes(IN_B_FLAT) +
        strike('eighth', '').replace('<note>', '<note><grace/>').replace('<voice>2', '<voice>1') +
        note('D'),
    )

    expect(mnx.performers?.[0]?.instrumentChanges?.[1].location).toEqual(at('m2', 0, 1))
    expect(losses).toEqual([])
  })

  test('changes after a grace note of a voice written after the one that changes', () => {
    const on = (instrument: string) =>
      HALF.replace('<voice>', `<instrument id="${instrument}"/><voice>`)
    const { mnx, losses } = convertParts(
      `<score-part id="P1"><part-name>Flute</part-name>${setUp('I1', 'Flute')}` +
        `${setUp('I2', 'Piccolo')}</score-part>`,
      partOf('P1', [
        on('I1') +
          on('I2') +
          '<backup><duration>4</duration></backup>' +
          inVoice(
            2,
            on('I1') + GRACE.replace('<voice>', '<instrument id="I1"/><voice>') + on('I2'),
          ),
      ]),
    )

    expect(mnx.performers?.[0]?.instrumentChanges?.[1].location).toEqual({
      measure: 'm1',
      position: { fraction: [1, 2], graceIndex: 0 },
    })
    expect(losses).toEqual([])
  })

  test('leaves a hairpin over the barline of the change with the first instrument', () => {
    const { mnx, losses } = convert(
      note('C') + wedge('crescendo'),
      wedge('stop') + attributes(IN_B_FLAT) + note('D'),
    )

    expect(mnx.parts.map(({ measures }) => measures.map(({ dynamics }) => dynamics))).toEqual([
      [
        [
          {
            type: 'gradual',
            wedgeType: 'increasing',
            position: { fraction: [1, 1] },
            end: at('m2', 0, 1),
          },
        ],
        undefined,
      ],
      [undefined, undefined],
    ])
    expect(losses).toEqual([])
  })

  test('gives a kit note to the instrument playing where it is struck', () => {
    const drum =
      '<note><unpitched><display-step>C</display-step><display-octave>5</display-octave>' +
      '</unpitched><duration>2</duration><voice>2</voice><type>half</type></note>'
    const { mnx } = convert(
      HALF +
        attributes(IN_B_FLAT) +
        HALF +
        '<backup><duration>4</duration></backup><forward><duration>2</duration></forward>' +
        drum,
    )

    expect(mnx.parts.map(({ kit }) => kit !== undefined)).toEqual([false, true])
  })
})

describe('a change of instrument in a measure of several voices', () => {
  const BACK = '<backup><duration>4</duration></backup>'
  const half = (step: string) => HALF.replace('<step>G', `<step>${step}`)
  const HALF_REST = HALF.replace(/<pitch>.*?<\/pitch>/, '<rest/>')

  test.each([
    [
      'the first voice',
      half('C') + attributes(IN_B_FLAT) + half('D') + BACK + inVoice(2, half('E') + half('F')),
    ],
    [
      'the second voice',
      half('C') + half('D') + BACK + inVoice(2, half('E') + attributes(IN_B_FLAT) + half('F')),
    ],
    [
      'a pass of its own',
      half('C') +
        half('D') +
        BACK +
        inVoice(2, half('E') + half('F')) +
        '<backup><duration>2</duration></backup>' +
        attributes(IN_B_FLAT),
    ],
  ])('moves the notes after it in time where it is written in %s', (_, body) => {
    const { sounded, losses } = convert(body)

    expect(sounded).toEqual(['C5+E5', 'C5+E5'])
    expect(losses).toEqual([])
  })

  test('leaves a note that sounds over it as the first instrument plays it', () => {
    const { mnx, sounded, losses } = convert(
      half('C') + attributes(IN_B_FLAT) + half('D') + BACK + inVoice(2, note('E')),
      note('D'),
    )

    expect(sounded).toEqual(['C5+C5+E5 C5'])
    expect(mnx.parts[0]?.transposition).toBeUndefined()
    expect(losses).toEqual([['unsupported:transposition-change', 'transpose', 1]])
  })

  test('writes the part out in the transposition of the first note in time', () => {
    const { mnx, sounded, losses } = convert(
      HALF_REST + attributes(IN_B_FLAT) + half('D') + BACK + inVoice(2, note('E')),
    )

    expect(sounded).toEqual(['C5+E5'])
    expect(mnx.parts[0]?.transposition).toBeUndefined()
    expect(losses).toEqual([['unsupported:transposition-change', 'transpose', 1]])
  })

  test('leaves the last change in time in force for the next measure', () => {
    const { sounded } = convert(
      HALF +
        QUARTER +
        attributes(IN_F) +
        QUARTER +
        BACK +
        inVoice(2, HALF_REST) +
        attributes(IN_B_FLAT) +
        inVoice(2, HALF_REST),
      note('C'),
    )

    expect(sounded).toEqual(['G5 -', 'F5 -', 'C5 F4'])
  })

  // The grace note leads into the note at the change.
  test.each([
    [
      'before',
      half('E') +
        GRACE +
        half('F') +
        BACK +
        inVoice(2, half('C') + attributes(IN_B_FLAT) + half('D')),
    ],
    [
      'after',
      half('C') +
        attributes(IN_B_FLAT) +
        half('D') +
        BACK +
        inVoice(2, half('E') + GRACE + half('F')),
    ],
  ])('moves a grace note at its point in a voice written %s it', (_, body) => {
    const { mnx, losses } = convert(body)

    expect(mnx.performers?.[0]?.instrumentChanges?.[1]?.location).toEqual({
      measure: 'm1',
      position: { fraction: [1, 2] },
    })
    const graces = mnx.parts.map(({ measures }) =>
      measures.flatMap(({ sequences }) =>
        sequences.flatMap(({ content }) =>
          content.flatMap((item) => (item.type === 'grace' ? item.content : [])),
        ),
      ),
    )
    expect(graces).toMatchObject([[], [{ notes: [{ pitch: { step: 'C', octave: 5 } }] }]])
    expect(losses).toEqual([])
  })

  test('moves the key the music sounds in from its place in time', () => {
    const { mnx, losses } = convert(
      half('C') +
        attributes(IN_B_FLAT) +
        half('D') +
        BACK +
        attributes(key(1)) +
        inVoice(2, half('E') + half('F')),
    )

    expect(mnx.global.measures[0]?.key).toEqual({ fifths: 1 })
    expect(losses.map(([code]) => code)).not.toContain('unsupported:transposition-change')
  })

  test('leaves a key written before a grace note before it as the first instrument reads it', () => {
    const { mnx, losses } = convert(
      attributes(key(2)) + GRACE + attributes(IN_B_FLAT, key(4)) + note('D'),
    )

    expect(mnx.global.measures[0]?.key).toEqual({ fifths: 2 })
    expect(losses.map(([code]) => code)).not.toContain('inconsistent:key')
  })

  test('moves a key written just before it', () => {
    const { mnx } = convert(attributes(key(2)) + attributes(IN_B_FLAT) + note('D'))

    expect(mnx.global.measures[0]?.key).toEqual({ fifths: 0 })
  })

  test('leaves a key between two changes and before a grace note in the first', () => {
    const { mnx } = convert(attributes(key(2), IN_B_FLAT) + GRACE + attributes(IN_F) + note('D'))

    expect(mnx.global.measures[0]?.key).toEqual({ fifths: 0 })
  })

  test.each([
    [
      'in the chord',
      note('A').replace('<note>', '<note><grace/><chord/>').replace('<duration>4</duration>', ''),
    ],
    ['with no <grace> of its own', note('A').replace('<note>', '<note><chord/>')],
  ])('plays a grace chord written around it on one instrument, a member %s', (_, member) => {
    const { mnx } = convert(
      HALF + GRACE.replace('</note>', '</note>' + attributes(IN_B_FLAT)) + member + HALF,
    )

    const chords = mnx.parts.flatMap(({ measures }) =>
      measures.flatMap(({ sequences }) =>
        sequences.flatMap(({ content }) =>
          content.flatMap((item) => (item.type === 'grace' ? item.content : [])),
        ),
      ),
    )
    expect(chords).toMatchObject([
      { notes: [{ pitch: { step: 'D' } }, { pitch: { step: 'A', octave: 5 } }] },
    ])
  })

  const WORDS = direction('<words>To Clarinet</words>')

  test('moves a key written before a direction at its point', () => {
    const { mnx } = convert(attributes(key(2)) + WORDS + attributes(IN_B_FLAT) + note('D'))

    expect(mnx.global.measures[0]?.key).toEqual({ fifths: 0 })
  })

  test('leaves a grace note written before a direction at its point', () => {
    const { mnx } = convert(HALF + GRACE + WORDS + attributes(IN_B_FLAT) + HALF)

    expect(mnx.performers?.[0]?.instrumentChanges?.[1]?.location.position).toEqual({
      fraction: [1, 2],
      graceIndex: 0,
    })
  })

  test('follows the one before it in the document where a <backup> reaches past the start', () => {
    const { sounded } = convert(
      attributes(IN_B_FLAT) +
        note('G') +
        '<backup><duration>8</duration></backup>' +
        attributes(IN_F) +
        inVoice(2, note('G')),
    )

    expect(sounded).toEqual(['C5+C5'])
  })

  test('reports a key that only a rest follows before it', () => {
    const { mnx, losses } = convert(
      attributes(key(2)) + HALF_REST + attributes(IN_B_FLAT) + half('D'),
    )

    expect(mnx.global.measures[0]?.key).toEqual({ fifths: 2 })
    expect(losses).toContainEqual(['unsupported:transposition-change', 'key', 1])
  })

  test('stands after a rest that lasts the measure another part states the time of', () => {
    const time = attributes('<time><beats>4</beats><beat-type>4</beat-type></time>')
    const { sounded } = convertParts(
      `${FLUTE}<score-part id="P2"><part-name>Clarinet</part-name></score-part>`,
      partOf('P1', [time + note('C'), note('C')]),
      partOf('P2', [inVoice(2, note('D')) + BACK + REST + attributes(IN_B_FLAT), note('D')]),
    )

    expect(sounded).toEqual(['C5 C5', 'D5+- -', '- C5'])
  })

  test('is written out in the transposition of its first key in time where no note is pitched', () => {
    const { mnx } = convert(
      HALF_REST +
        attributes(IN_B_FLAT, key(1)) +
        HALF_REST +
        BACK +
        attributes(key(0)) +
        inVoice(2, HALF_REST + HALF_REST),
    )

    expect(mnx.parts[0]?.transposition).toBeUndefined()
  })
})

describe('a mark over a change of instrument', () => {
  const message = (mark: string) =>
    `${mark} runs over a change of instrument. MNX gives each instrument a part of its own, and ` +
    `states ${mark === 'A tie' ? 'a tie between notes' : `${mark.toLowerCase()} over events`} of one part. `

  test('is a slur that goes on into the other part', () => {
    const { mnx, losses } = convert(
      note('C', { notations: '<slur type="start"/>' }),
      attributes(IN_B_FLAT) + note('D', { notations: '<slur type="stop"/>' }),
    )

    const [first, second] = mnx.parts.map(({ measures }) =>
      measures.flatMap(({ sequences }) => sequences.flatMap(({ content: items }) => items)),
    )
    const end = second?.[0]
    expect(first).toMatchObject([{ slurs: [{ target: end && 'id' in end ? end.id : 'none' }] }])
    expect(losses).toEqual([])
  })

  test('is a lyric extender that goes on into the other part', () => {
    const lyric = (body: string) => `<lyric number="1">${body}</lyric></note>`
    const { mnx, losses } = convert(
      note('C').replace(
        '</note>',
        lyric('<syllabic>single</syllabic><text>Ah</text><extend type="start"/>'),
      ),
      attributes(IN_B_FLAT) + note('D').replace('</note>', lyric('<extend type="stop"/>')),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([])
  })

  const at = (measure: string, ...fraction: number[]) => ({ measure, position: { fraction } })

  test('is a hairpin cut in two', () => {
    const { mnx, losses, messages } = convert(
      direction('<wedge type="crescendo"/>') + note('C'),
      attributes(IN_B_FLAT) + HALF + direction('<wedge type="stop"/>') + HALF,
    )

    expect(mnx.parts.map(({ measures }) => measures.map(({ dynamics }) => dynamics))).toMatchObject(
      [
        [[{ position: { fraction: [0, 1] }, end: at('m2', 0, 1) }], undefined],
        [undefined, [{ position: { fraction: [0, 1] }, end: at('m2', 1, 2) }]],
      ],
    )
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 2]])
    expect(messages).toEqual([
      'A hairpin runs over a change of instrument. MNX gives each instrument a part of its own, ' +
        'and the part holds a hairpin only while it plays. The hairpin is cut at the change.',
    ])
  })

  test('is a hairpin that keeps the wording and the level of each end there', () => {
    const wording = (text: string) =>
      `<dynamics><other-dynamics>${text}</other-dynamics></dynamics>`
    const { mnx } = convert(
      attributes('<staves>2</staves>') +
        direction(`${wording('cresc.')}<wedge type="crescendo" niente="yes"/>`).replace(
          '</direction>',
          '<staff>1</staff></direction>',
        ) +
        note('C'),
      attributes(IN_B_FLAT) + note('D'),
      attributes(CONCERT) +
        note('C') +
        direction(`${wording('sub.')}<wedge type="stop"/>`).replace(
          '</direction>',
          '<staff>2</staff></direction>',
        ),
    )

    const hairpins = mnx.parts.flatMap(({ measures }) =>
      measures.flatMap(({ dynamics }) => dynamics ?? []),
    )
    expect(
      hairpins.map(({ prefix, suffix, ...hairpin }) => [
        prefix,
        suffix,
        'value' in hairpin,
        'staffEnd' in hairpin,
      ]),
    ).toEqual([
      ['cresc.', undefined, true, false],
      [undefined, 'sub.', false, true],
      [undefined, undefined, false, false],
    ])
  })

  test('is a hairpin into the grace notes of the next instrument', () => {
    const { mnx, losses } = convert(
      direction('<wedge type="crescendo"/>') + note('C'),
      attributes(IN_B_FLAT) + GRACE + direction('<wedge type="stop"/>') + note('D'),
    )

    expect(
      mnx.parts.map(({ measures }) => measures.map(({ dynamics }) => dynamics?.length)),
    ).toEqual([
      [1, undefined],
      [undefined, 1],
    ])
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 2]])
  })

  test('is reported at the measure where the next instrument has no note', () => {
    const { losses } = convert(
      direction('<wedge type="crescendo"/>') + note('C'),
      attributes(IN_B_FLAT) + '<forward><duration>4</duration></forward>',
      note('D') + direction('<wedge type="stop"/>'),
    )

    expect(losses).toEqual([['unrepresentable:instrument-change', 'measure', 2]])
  })

  test('is a tie that is left out', () => {
    const { mnx, losses, messages } = convert(
      note('C', { notations: '<tied type="start"/>' }),
      attributes(IN_B_FLAT) + note('D', { notations: '<tied type="stop"/>' }),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(JSON.stringify(mnx)).not.toContain('"ties"')
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 2]])
    expect(messages).toEqual([message('A tie') + 'The tie is left out.'])
  })

  test('is a tie into a tuplet, that is left out', () => {
    const { mnx, losses } = convert(
      triplet().replace(/(.*)(<notations>)/, '$1$2<tied type="start"/>') +
        HALF.replace('</note>', '</note>'),
      attributes(IN_B_FLAT) + note('A'),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses.map(([code]) => code)).not.toContain('unsupported:transposition-change')
  })

  test('is a tie that one instrument holds while another plays between', () => {
    const { mnx, losses } = convert(
      HALF.replace('</note>', '<notations><tied type="start"/></notations></note>') +
        attributes(IN_B_FLAT) +
        inVoice(2, QUARTER) +
        attributes(CONCERT) +
        QUARTER.replace('</note>', '<notations><tied type="stop"/></notations></note>'),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(JSON.stringify(mnx.parts[0])).toContain('"ties"')
    expect(losses.map(([code]) => code)).not.toContain('unrepresentable:instrument-change')
  })

  const beamed = (step: string, value: '16th' | 'eighth', ...beams: string[]) =>
    note(step)
      .replace('<duration>4', `<duration>${value === 'eighth' ? '0.5' : '0.25'}`)
      .replace(
        '<type>whole</type>',
        `<type>${value}</type>` +
          beams.map((type, level) => `<beam number="${String(level + 1)}">${type}</beam>`).join(''),
      )
  const beamsOf = (mnx: MNXDocument) =>
    mnx.parts.map(({ measures }) =>
      measures.map(({ beams }) =>
        beams?.map(({ events, beams: inner }) => [
          events.length,
          inner?.map((one) => one.events.length),
        ]),
      ),
    )

  test('is a beam cut in two, with a hook where one note is left of a beam inside it', () => {
    const { mnx, losses, messages } = convert(
      beamed('C', 'eighth', 'begin') +
        beamed('C', '16th', 'continue', 'begin') +
        attributes(IN_B_FLAT) +
        beamed('C', '16th', 'continue', 'continue') +
        beamed('C', '16th', 'end', 'end') +
        QUARTER.repeat(2),
    )

    expect(beamsOf(mnx)).toEqual([[[[2, [1]]]], [[[2, [2]]]]])
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 1]])
    expect(messages).toEqual([message('A beam') + 'The beam is cut at the change.'])
  })

  test('is a beam over a barline whose second piece starts in the next measure', () => {
    const { mnx } = convert(
      QUARTER.repeat(3) + beamed('C', 'eighth', 'begin') + beamed('C', 'eighth', 'continue'),
      attributes(IN_B_FLAT) +
        beamed('D', 'eighth', 'continue') +
        beamed('D', 'eighth', 'end') +
        QUARTER.repeat(3),
    )

    expect(beamsOf(mnx)).toEqual([
      [[[2, undefined]], undefined],
      [undefined, [[2, undefined]]],
    ])
  })

  test('is a beam that leaves one note to each instrument, and is left out', () => {
    const { mnx, losses } = convert(
      beamed('C', 'eighth', 'begin') +
        attributes(IN_B_FLAT) +
        beamed('C', 'eighth', 'end') +
        QUARTER.repeat(3),
    )

    expect(beamsOf(mnx)).toEqual([[undefined], [undefined]])
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 1]])
  })

  test('is an octave shift cut in two', () => {
    const { mnx, losses, messages } = convert(
      direction('<octave-shift type="down" size="8"/>') + note('C'),
      HALF + GRACE + QUARTER + attributes(IN_B_FLAT) + QUARTER,
      note('D') + direction('<octave-shift type="stop" size="8"/>'),
    )

    expect(mnx.parts.map(({ measures }) => measures.map(({ ottavas }) => ottavas))).toEqual([
      [
        [
          {
            value: 1,
            position: { fraction: [0, 1] },
            end: { measure: 'm2', position: { fraction: [1, 2], graceIndex: 0 } },
          },
        ],
        undefined,
        undefined,
      ],
      [undefined, [{ value: 1, position: { fraction: [3, 4] }, end: at('m3', 0, 1) }], undefined],
    ])
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 2]])
    expect(messages).toEqual([
      message('An octave shift') + 'The octave shift is cut at the change.',
    ])
  })
  test('leaves the marks that stay on one instrument as they are', () => {
    const tremolo = (type: string) =>
      QUARTER.replace(
        '</note>',
        `<notations><ornaments><tremolo type="${type}">3</tremolo></ornaments></notations></note>`,
      )
        .replace('quarter', 'half')
        .replace(
          '</type>',
          '</type><time-modification><actual-notes>2</actual-notes>' +
            '<normal-notes>1</normal-notes></time-modification>',
        )
    const { mnx, losses } = convert(
      direction('<octave-shift type="down" size="8"/>') +
        beamed('C', 'eighth', 'begin') +
        beamed('C', 'eighth', 'end') +
        tremolo('start') +
        tremolo('stop') +
        direction('<octave-shift type="stop" size="8"/>') +
        attributes(IN_B_FLAT) +
        QUARTER.replace('</note>', '<notations><tied type="let-ring"/></notations></note>'),
    )

    expect(mnx.parts[0]?.measures[0]).toMatchObject({
      beams: [{ events: [expect.anything(), expect.anything()] }],
      ottavas: [{ position: { fraction: [0, 1] }, end: at('m1', 1, 2) }],
    })
    expect(JSON.stringify(mnx.parts[1])).toContain('"lv":true')
    expect(losses).toEqual([])
  })

  test('is a hairpin that ends after the grace notes of the instrument before', () => {
    const { mnx } = convert(
      direction('<wedge type="crescendo"/>') + HALF + GRACE + attributes(IN_B_FLAT) + HALF,
      note('D') + direction('<wedge type="stop"/>'),
    )

    const change = { fraction: [1, 2], graceIndex: 0 }
    expect(mnx.parts.map(({ measures }) => measures[0]?.dynamics)).toMatchObject([
      [{ end: { measure: 'm1', position: change } }],
      [{ position: change }],
    ])
  })

  test('is an octave shift that starts after the last note of its instrument', () => {
    const { mnx, losses } = convert(
      attributes('<staves>2</staves>') +
        direction('<words>a</words>') +
        HALF +
        direction('<octave-shift type="down" size="8"/>') +
        attributes(IN_B_FLAT) +
        '<forward><duration>1</duration></forward>' +
        QUARTER +
        direction('<octave-shift type="stop" size="8"/>'),
    )

    expect(mnx.parts.map(({ measures }) => measures[0]?.ottavas)).toMatchObject([
      undefined,
      [{ end: at('m1', 3, 4) }],
    ])
    expect(losses.map(([code]) => code)).not.toContain('unrepresentable:instrument-change')
  })

  test('is an octave shift that ends an instrument on a note without grace notes', () => {
    const { mnx } = convert(
      direction('<octave-shift type="down" size="8"/>') + triplet() + HALF,
      attributes(IN_B_FLAT) + note('D') + direction('<octave-shift type="stop" size="8"/>'),
    )

    expect(mnx.parts.map(({ measures }) => measures.map(({ ottavas }) => ottavas))).toMatchObject([
      [[{ end: at('m1', 1, 2) }], undefined],
      [undefined, [{ position: { fraction: [0, 1] }, end: at('m2', 0, 1) }]],
    ])
  })

  test('is a beam whose inner beam is all in one piece', () => {
    const { mnx } = convert(
      beamed('C', 'eighth', 'begin') +
        beamed('C', 'eighth', 'continue') +
        attributes(IN_B_FLAT) +
        beamed('C', '16th', 'continue', 'begin') +
        beamed('C', '16th', 'end', 'end') +
        beamed('C', 'eighth', 'begin') +
        beamed('C', 'eighth', 'end') +
        QUARTER,
    )

    expect(beamsOf(mnx)).toEqual([
      [[[2, undefined]]],
      [
        [
          [2, [2]],
          [2, undefined],
        ],
      ],
    ])
  })

  test('leaves a beam inside a tuplet with its notes', () => {
    const beams = ['begin', 'continue', 'end']
    let place = 0
    const beamedTriplet = triplet()
      .replaceAll('<duration>2', '<duration>1')
      .replaceAll('<type>quarter</type>', '<type>eighth</type>')
      .replaceAll(
        '</time-modification>',
        () => `</time-modification><beam number="1">${String(beams[place++])}</beam>`,
      )
    const { mnx, losses } = convert(QUARTER + attributes(IN_B_FLAT) + beamedTriplet + HALF)

    expect(beamsOf(mnx)).toEqual([[undefined], [[[3, undefined]]]])
    expect(losses).toEqual([])
  })

  const DOWN = direction('<octave-shift type="down" size="8"/>')
  const STOP = direction('<octave-shift type="stop" size="8"/>')
  const REST_QUARTER = QUARTER.replace(/<pitch>.*?<\/pitch>/, '<rest/>')
  const ottavasOf = (mnx: MNXDocument) =>
    mnx.parts.map(({ measures }) =>
      measures.map(({ ottavas }) => ottavas?.map(({ position, end }) => [position, end])),
    )
  const NEXT = [[{ fraction: [0, 1] }, at('m2', 0, 1)]]

  test.each([
    ['the last of two grace notes', HALF + QUARTER + QUARTER + GRACE + GRACE, [1, 1, 1]],
    ['a note of a tuplet', HALF + triplet(), [5, 6]],
    ['a rest', HALF + QUARTER + REST_QUARTER, [3, 4]],
    ['a note with grace notes elsewhere', HALF + GRACE + QUARTER + QUARTER, [3, 4]],
    [
      'the last event of two voices',
      HALF + QUARTER + QUARTER + '<backup><duration>4</duration></backup>' + inVoice(2, HALF),
      [3, 4],
    ],
    [
      'an event of two voices',
      `${HALF}${HALF}<backup><duration>4</duration></backup>${inVoice(2, HALF + HALF)}`,
      [1, 2],
    ],
    [
      'a note above the grace notes that end another voice',
      `${HALF}${QUARTER}${QUARTER}<backup><duration>4</duration></backup>` +
        inVoice(2, HALF + QUARTER + GRACE),
      [3, 4, 0],
    ],
  ])('is an octave shift that ends an instrument on %s', (_, first, [num, den, graceIndex]) => {
    const { mnx } = convert(DOWN + first, attributes(IN_B_FLAT) + note('D') + STOP)

    expect(ottavasOf(mnx)).toEqual([
      [
        [
          [
            { fraction: [0, 1] },
            {
              measure: 'm1',
              position: {
                fraction: [num, den],
                ...(graceIndex === undefined ? {} : { graceIndex }),
              },
            },
          ],
        ],
        undefined,
      ],
      [undefined, NEXT],
    ])
  })

  test('is an octave shift written at the end of the measure before its first note', () => {
    const { mnx } = convert(note('C') + DOWN, HALF + attributes(IN_B_FLAT) + HALF + STOP)

    expect(ottavasOf(mnx)).toEqual([
      [[[{ fraction: [1, 1] }, at('m2', 0, 1)]], undefined],
      [undefined, [[{ fraction: [1, 2] }, at('m2', 1, 2)]]],
    ])
  })

  test('is an octave shift the next instrument reaches after a gap', () => {
    const on = (staff: number, body: string) =>
      body
        .replaceAll('</type>', `</type><staff>${String(staff)}</staff>`)
        .replaceAll('</direction>', `<staff>${String(staff)}</staff></direction>`)
    const { mnx } = convert(
      attributes('<staves>2</staves>') +
        on(1, HALF) +
        attributes(IN_B_FLAT) +
        on(1, HALF) +
        '<backup><duration>4</duration></backup>' +
        attributes(CONCERT) +
        on(2, DOWN + inVoice(2, HALF)) +
        attributes(IN_B_FLAT) +
        '<forward><duration>1</duration></forward>' +
        on(2, inVoice(2, QUARTER) + STOP),
    )

    expect(ottavasOf(mnx)).toEqual([
      [[[{ fraction: [0, 1] }, at('m1', 0, 1)]]],
      [[[{ fraction: [3, 4] }, at('m1', 3, 4)]]],
    ])
  })

  test('is a hairpin that ends at the same beat of a later measure', () => {
    const { mnx } = convert(
      wedge('crescendo') + HALF + attributes(IN_B_FLAT) + HALF,
      HALF + wedge('stop') + HALF,
    )

    expect(
      mnx.parts.map(({ measures: [measure] }) =>
        measure?.dynamics?.map((mark) => mark.type === 'gradual' && mark.end),
      ),
    ).toEqual([[at('m1', 1, 2)], [at('m2', 1, 2)]])
  })

  test.each([
    ['in a measure of rest', wedge('crescendo') + REST, [0, 1]],
    [
      'where a voice rests through the measure',
      HALF + wedge('crescendo') + '<backup><duration>2</duration></backup>' + inVoice(2, REST),
      [1, 2],
    ],
    [
      'where another voice ends',
      HALF +
        wedge('crescendo') +
        HALF +
        '<backup><duration>4</duration></backup>' +
        inVoice(2, HALF),
      [1, 2],
    ],
  ])('is a hairpin that starts before the barline, %s', (_, second, start) => {
    const { mnx } = convert(note('C'), second, attributes(IN_B_FLAT) + note('D') + wedge('stop'))

    expect(mnx.parts[0]?.measures[1]?.dynamics?.map(({ position }) => position)).toEqual([
      { fraction: start },
    ])
  })

  test('is a hairpin that starts at a barline before grace notes of its instrument', () => {
    const { mnx } = convert(
      note('C') + wedge('crescendo'),
      GRACE + attributes(IN_B_FLAT) + note('D') + wedge('stop'),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toHaveLength(1)
    expect(mnx.parts[1]?.measures[1]?.dynamics).toHaveLength(1)
  })

  test('is reported once for the marks of a kind that one change cuts', () => {
    const tied = (step: string, type: string, chord = '') =>
      note(step, { notations: `<tied type="${type}"/>` }).replace('<note>', `<note>${chord}`)
    const { losses } = convert(
      tied('C', 'start') + tied('E', 'start', '<chord/>'),
      // The notes sound a whole tone below what the instrument reads.
      attributes(IN_B_FLAT) +
        tied('D', 'stop') +
        tied('F', 'stop', '<chord/>').replace('</step>', '</step><alter>1</alter>'),
    )

    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 2]])
  })
})

describe('a part that cannot be split at its change of instrument', () => {
  const MESSAGE =
    'A part changes instrument where it cannot be split: two instruments play at once, a ' +
    'tuplet, a tremolo or a group of grace notes holds notes of both, a measure repeat runs ' +
    'over the change, or the part has more than 32 instruments. MNX gives each instrument a ' +
    'part of its own, and splitting such a part is not converted yet. The transposition in ' +
    'force at the first pitched note is written out; the notes sound as each instrument plays ' +
    'them.'

  test('is reported where a tuplet holds notes of both instruments', () => {
    const { mnx, losses, messages } = convert(
      triplet().replace('</note>', '</note>' + attributes(IN_B_FLAT)) + HALF,
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses).toEqual([['unsupported:transposition-change', 'transpose', 1]])
    expect(messages).toEqual([MESSAGE])
  })

  // A tuplet with notes ends at or before the change.
  test('is reported where the other instrument starts under the end of a tuplet', () => {
    const rests = triplet().replace(
      /(<note>.*?<\/note>)(.*?<\/note>)(.*?<\/note>)/,
      (_, first: string, second: string, third: string) =>
        first +
        [second, third].map((one) => one.replace(/<pitch>.*?<\/pitch>/, '<rest/>')).join(''),
    )
    const { mnx } = convert(
      attributes('<divisions>3</divisions>') +
        rests +
        `<backup><duration>${String(6 - 2)}</duration></backup>`.replace('4', '1') +
        attributes(IN_B_FLAT) +
        inVoice(2, HALF),
    )

    expect(mnx.parts).toHaveLength(1)
  })

  test('is reported where one instrument plays grace notes over those of the other', () => {
    const { mnx } = convert(
      HALF + GRACE + attributes(IN_B_FLAT) + GRACE + HALF.replace('<step>G', '<step>A'),
    )

    expect(mnx.parts).toHaveLength(1)
  })

  test('is reported where a kit note sounds over the change', () => {
    const drum =
      '<note><unpitched><display-step>C</display-step><display-octave>5</display-octave>' +
      '</unpitched><duration>4</duration><voice>2</voice><type>whole</type></note>'
    const { mnx } = convert(
      HALF + attributes(IN_B_FLAT) + HALF + '<backup><duration>4</duration></backup>' + drum,
    )

    expect(mnx.parts).toHaveLength(1)
  })

  test('is split where a hairpin ends at the change', () => {
    const direction = (type: string) =>
      `<direction><direction-type><wedge type="${type}"/></direction-type></direction>`
    const { mnx, losses } = convert(
      direction('crescendo') + note('C') + direction('stop'),
      attributes(IN_B_FLAT) + note('D'),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([])
  })

  // Each part holds every measure, so the parts of a part that changes to a
  // new instrument in each measure would grow with the square of its length.
  test('is reported where it changes between more than 32 instruments', () => {
    const changing = (count: number) =>
      convert(
        ...Array.from(
          { length: count },
          (_, index) => attributes(transpose(0, -index)) + note('C'),
        ),
      )

    expect(changing(32).mnx.parts).toHaveLength(32)
    const { mnx, losses } = changing(33)
    expect(mnx.parts).toHaveLength(1)
    expect(losses).toHaveLength(32)
  })

  test('counts the instruments that only rest', () => {
    const { mnx } = convert(
      note('C'),
      ...Array.from({ length: 33 }, (_, index) => attributes(transpose(0, -index)) + REST),
    )

    expect(mnx.parts).toHaveLength(1)
  })

  test('is split where a hairpin stops at the start of the next measure', () => {
    const { mnx, losses } = convert(
      wedge('crescendo') + note('C'),
      attributes(IN_B_FLAT) + wedge('stop') + note('D'),
    )

    expect(mnx.parts).toHaveLength(2)
    expect(losses).toEqual([])
  })

  test('is reported where a measure repeat runs into the other instrument', () => {
    const { mnx } = convert(
      note('C'),
      note('D'),
      attributes('<measure-style><measure-repeat type="start">2</measure-repeat></measure-style>') +
        REST,
      attributes(IN_B_FLAT) + REST,
      attributes('<measure-style><measure-repeat type="stop"/></measure-style>') + note('E'),
    )

    expect(mnx.parts).toHaveLength(1)
  })

  test('is reported where a measure repeat repeats the other instrument', () => {
    const { mnx, losses } = convert(
      note('C'),
      attributes(
        IN_B_FLAT,
        '<measure-style><measure-repeat type="start">1</measure-repeat></measure-style>',
      ) + REST,
      attributes('<measure-style><measure-repeat type="stop"/></measure-style>') + note('D'),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses.map(([code]) => code)).toContain('unsupported:transposition-change')
  })
})

describe('a change of instrument at a point the two instruments share', () => {
  const position = (at: number, of: number, graceIndex?: number) => ({
    fraction: [at, of],
    ...(graceIndex === undefined ? {} : { graceIndex }),
  })
  const changesOf = (mnx: MNXDocument) =>
    mnx.performers?.[0]?.instrumentChanges?.map(({ part, location }) => [
      part,
      location.measure,
      location.position,
    ])
  const RESTING_TRIPLET = triplet().replace(/<pitch>.*?<\/pitch>/, '<rest/>')
  const octaveShift = (type: string) => direction(`<octave-shift type="${type}" size="8"/>`)

  test('is at the start of a tuplet that opens with a rest', () => {
    const { mnx, losses } = convert(
      HALF + attributes(IN_B_FLAT) + octaveShift('down') + RESTING_TRIPLET + octaveShift('stop'),
    )

    expect(changesOf(mnx)?.[1]).toEqual(['p1', 'm1', position(1, 2)])
    expect(mnx.parts.map(({ measures }) => measures[0]?.ottavas?.length)).toEqual([undefined, 1])
    expect(losses).toEqual([])
  })

  test('is after the grace notes that stand where such a tuplet starts', () => {
    const { mnx, losses } = convert(HALF + GRACE + attributes(IN_B_FLAT) + RESTING_TRIPLET)

    expect(changesOf(mnx)?.[1]).toEqual(['p1', 'm1', position(1, 2, 0)])
    expect(losses).toEqual([])
  })

  test('is not made where the first instrument plays into such a tuplet', () => {
    const intoTuplet =
      attributes('<divisions>2</divisions>') +
      QUARTER.replace('<duration>1', '<duration>3').replace('</type>', '</type><dot/>') +
      '<backup><duration>1</duration></backup>'
    const { mnx, losses } = convert(
      QUARTER + intoTuplet + attributes(IN_B_FLAT) + inVoice(2, RESTING_TRIPLET),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses.map(([code]) => code)).toEqual(['unsupported:transposition-change'])
  })

  test('is at the start of such a tuplet after notes at that beat of the measure before', () => {
    const { mnx } = convert(HALF + HALF, HALF + attributes(IN_B_FLAT) + RESTING_TRIPLET)

    expect(changesOf(mnx)?.[1]).toEqual(['p1', 'm2', position(1, 2)])
  })

  test('is after the grace notes at the start of a measure', () => {
    const { mnx, sounded, losses } = convert(note('C'), GRACE + attributes(IN_B_FLAT) + note('D'))

    expect(changesOf(mnx)?.[1]).toEqual(['p1', 'm2', position(0, 1, 0)])
    expect(sounded).toEqual(['C5 ', '- C5'])
    expect(losses).toEqual([])
  })

  test('ends in a new system after the grace notes that open it', () => {
    const { mnx } = convert(
      note('C'),
      attributes(IN_B_FLAT) + note('D'),
      '<print new-system="yes"/>' + GRACE + attributes(CONCERT) + note('D'),
    )
    const systems = mnx.scores?.[0]?.pages?.flatMap((page) => page.systems)

    expect(systems?.map(({ staffChanges }) => staffChanges?.map(({ end }) => end))).toEqual([
      [undefined],
      [{ measure: 'm3', position: position(0, 1, 0) }],
    ])
  })

  test('states no grace index where the grace notes of a voice are at an earlier beat', () => {
    const { mnx } = convert(
      HALF + GRACE + '<forward><duration>1</duration></forward>' + attributes(IN_B_FLAT) + QUARTER,
    )

    expect(changesOf(mnx)?.[1]).toEqual(['p1', 'm1', position(3, 4)])
  })

  test('is not made where both instruments play grace notes there', () => {
    const { mnx, losses } = convert(
      HALF +
        GRACE +
        attributes(IN_B_FLAT) +
        '<backup><duration>2</duration></backup><forward><duration>2</duration></forward>' +
        inVoice(2, GRACE + HALF),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses.map(([code]) => code)).toEqual(['unsupported:transposition-change'])
  })

  test('leaves a kit note before the first pitched note with its instrument', () => {
    const struck = QUARTER.replace(
      /<pitch>.*?<\/pitch>/,
      '<unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched>',
    )
    const { mnx, losses } = convert(
      attributes('<clef><sign>G</sign><line>2</line></clef>') +
        struck +
        QUARTER +
        attributes(IN_B_FLAT) +
        HALF,
    )

    expect(mnx.parts.map(({ kit }) => Object.keys(kit ?? {}).length)).toEqual([1, 0])
    expect(losses).toEqual([])
  })

  test('leaves out a voice where its instrument does not play', () => {
    const { mnx } = convert(
      HALF +
        attributes(IN_B_FLAT) +
        HALF +
        '<backup><duration>1</duration></backup>' +
        inVoice(2, QUARTER),
    )

    expect(mnx.parts.map(({ measures }) => measures[0]?.sequences.length)).toEqual([1, 2])
  })

  test('leaves the arpeggio of a grace chord with its notes', () => {
    const { mnx, losses } = convert(
      HALF +
        GRACE.replace('</note>', '<notations><arpeggiate/></notations></note>') +
        GRACE.replace('<note>', '<note><chord/>')
          .replace('<step>D', '<step>F')
          .replace('</note>', '<notations><arpeggiate/></notations></note>') +
        attributes(IN_B_FLAT) +
        HALF,
    )

    expect(mnx.parts.map(({ measures }) => measures[0]?.arpeggios?.length)).toEqual([1, undefined])
    expect(losses).toEqual([])
  })

  // A position without a grace index stands before every grace note there.
  test('leaves a mark before the grace notes with the instrument that plays them', () => {
    const { mnx, losses } = convert(
      HALF +
        direction('<dynamics><p/></dynamics>') +
        direction('<words>dolce</words>') +
        GRACE +
        attributes(IN_B_FLAT) +
        HALF,
    )

    expect(mnx.parts.map(({ measures }) => measures[0]?.dynamics?.length)).toEqual([1, undefined])
    expect(mnx.parts.map(({ measures }) => measures[0]?.text?.length)).toEqual([1, undefined])
    expect(losses).toEqual([])
  })

  test('cuts an octave shift and a hairpin that start on those grace notes', () => {
    const { mnx, losses } = convert(
      HALF +
        octaveShift('down') +
        wedge('crescendo') +
        GRACE +
        attributes(IN_B_FLAT) +
        HALF +
        octaveShift('stop') +
        wedge('stop'),
    )
    const marks = mnx.parts.map(({ measures: [measure] }) => [
      measure?.ottavas?.map(({ position, end }) => [position, end.position]),
      measure?.dynamics?.map((mark) => mark.position),
    ])

    expect(marks).toEqual([
      [[[position(1, 2), position(1, 2, 1)]], [position(1, 2)]],
      [[[position(1, 2, 0), position(1, 2, 0)]], [position(1, 2, 0)]],
    ])
    expect(losses.map(([code]) => code)).toEqual([
      'unrepresentable:instrument-change',
      'unrepresentable:instrument-change',
    ])
  })

  test('starts a hairpin written at the barline with the next instrument', () => {
    const { mnx, losses } = convert(
      note('C') + wedge('crescendo'),
      attributes(IN_B_FLAT) + note('D') + wedge('stop'),
    )

    expect(mnx.parts.map((part) => part.measures.map((one) => one.dynamics?.length))).toEqual([
      [undefined, undefined],
      [undefined, 1],
    ])
    expect(mnx.parts[1]?.measures[1]?.dynamics?.[0]?.position).toEqual(position(0, 1))
    expect(losses).toEqual([])
  })
})

describe('an octave shift over a change of instrument on a grand staff', () => {
  const staff = (at: number) => `<staff>${String(at)}</staff>`
  const shift = (type: string) =>
    `<direction><direction-type><octave-shift type="${type}" size="8"/></direction-type>` +
    `${staff(2)}</direction>`
  const on = (at: number, body: string) => body.replace(/(<type>\w+<\/type>)/g, `$1${staff(at)}`)
  const upper = (change: string) => on(1, HALF) + attributes(change) + on(1, HALF)

  test('covers the notes a voice of the other staff writes on it', () => {
    const chord = on(1, HALF) + on(2, HALF).replace('<note>', '<note><chord/>')
    const { mnx, losses } = convert(
      attributes('<staves>2</staves>') +
        shift('down') +
        chord +
        attributes(IN_B_FLAT) +
        chord +
        shift('stop'),
    )

    expect(mnx.parts.map(({ measures }) => measures[0]?.ottavas?.length)).toEqual([1, 1])
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 1]])
  })

  test('is kept and reported where nothing sounds on its staff', () => {
    const { mnx, losses } = convert(
      attributes('<staves>2</staves>') +
        shift('down') +
        upper(IN_B_FLAT) +
        '<backup><duration>4</duration></backup>' +
        REST.replace('</voice>', `</voice>${staff(2)}`).replace('<voice>1', '<voice>2') +
        shift('stop'),
    )

    expect(mnx.parts.map(({ measures }) => measures[0]?.ottavas?.length)).toEqual([1, undefined])
    expect(losses).toEqual([['unrepresentable:instrument-change', 'note', 1]])
  })
})

describe('an octave shift beside a change of instrument on a grand staff', () => {
  test('is not reported where one instrument plays through it', () => {
    const { mnx, losses } = convert(
      attributes('<staves>2</staves>') +
        note('C').replace('</type>', '</type><staff>1</staff>') +
        '<backup><duration>4</duration></backup>' +
        direction('<octave-shift type="down" size="8"/>').replace(
          '</direction>',
          '<staff>2</staff></direction>',
        ) +
        REST.replace('</voice>', '</voice><staff>2</staff>').replace('<voice>1', '<voice>2') +
        direction('<octave-shift type="stop" size="8"/>').replace(
          '</direction>',
          '<staff>2</staff></direction>',
        ),
      attributes(IN_B_FLAT) + note('D').replace('</type>', '</type><staff>1</staff>'),
    )

    expect(mnx.parts[0]?.measures[0]?.ottavas).toHaveLength(1)
    expect(losses).toEqual([])
  })
})

describe('the key signature of an instrument that enters inside a measure', () => {
  const TRANSPOSED = QUARTER + attributes(IN_B_FLAT) + QUARTER

  test.each([
    ['plays there only', TRANSPOSED + attributes(CONCERT) + HALF],
    ['plays on', QUARTER + QUARTER + attributes(IN_B_FLAT) + HALF],
  ])('is reported there where it keeps the one before and %s', (_, first) => {
    const { losses } = convert(attributes(key(0)) + first, note('D'))

    expect(losses).toEqual([['unrepresentable:cross-part-key', 'key', 1]])
  })

  const IN_A = transpose(-2, -3)

  test.each([
    [
      'before a key for the next measure',
      HALF + attributes(IN_A) + QUARTER + QUARTER + attributes(key(-1)),
    ],
    [
      'after a key of the instrument before',
      QUARTER + attributes(key(-3), IN_A) + HALF + attributes(IN_B_FLAT) + QUARTER,
    ],
  ])('is reported where it enters %s', (_, body) => {
    const { losses } = convertParts(
      `${FLUTE}<score-part id="P2"><part-name>Clarinet</part-name></score-part>`,
      partOf('P1', [attributes(key(0)) + note('C')]),
      partOf('P2', [attributes(key(2), IN_B_FLAT) + body]),
    )

    expect(losses).toContainEqual(['unrepresentable:cross-part-key', 'key', 1])
  })

  test('is not reported where the instrument states its own', () => {
    const { losses } = convertParts(
      `${FLUTE}<score-part id="P2"><part-name>Clarinet</part-name></score-part>`,
      partOf('P1', [attributes(key(0)) + note('C')]),
      partOf('P2', [attributes(key(2), IN_B_FLAT) + HALF + attributes(key(-3), IN_A) + HALF]),
    )

    expect(losses.map(([code]) => code)).not.toContain('unrepresentable:cross-part-key')
  })

  const GRACE = QUARTER.replace('<note>', '<note><grace/>').replace('<duration>1</duration>', '')

  // Two sharps, and four on an instrument in B flat, both sound as D major.
  test.each([
    ['with its transposition', GRACE + attributes(key(4), IN_B_FLAT)],
    ['before its transposition', GRACE + attributes(key(4)) + attributes(IN_B_FLAT)],
  ])('is not reported where it is stated after grace notes at the start, %s', (_, change) => {
    const { mnx, losses } = convert(attributes(key(2)) + change + note('D'), note('D'))

    expect(convert(change + note('D')).losses).toEqual([])

    expect(mnx.parts).toHaveLength(2)
    expect(mnx.global.measures[0]?.key?.fifths).toBe(2)
    expect(losses).toEqual([])
  })

  test.each([
    ['states none after grace notes at the start', GRACE + attributes(IN_B_FLAT) + note('D')],
    [
      'enters after the note of the grace notes',
      GRACE + attributes(key(2)) + HALF + attributes(IN_B_FLAT) + HALF,
    ],
    [
      'enters after later grace notes',
      GRACE + attributes(key(2)) + HALF + GRACE + attributes(IN_B_FLAT) + HALF,
    ],
    [
      'enters after grace notes that follow the key',
      GRACE + attributes(key(2)) + GRACE + attributes(IN_B_FLAT) + note('D'),
    ],
  ])('is reported where the instrument %s', (_, body) => {
    const { losses } = convert(attributes(key(2)) + body)

    expect(losses).toEqual([['unrepresentable:cross-part-key', 'key', 1]])
  })

  test('is reported for the last of several instruments', () => {
    const list =
      `<score-part id="P1"><part-name>Reed</part-name>${setUp('I1', 'Flute')}` +
      `${setUp('I2', 'Oboe')}${setUp('I3', 'Clarinet')}</score-part>`
    const by = (instrument: string, body: string) =>
      body.replace('<voice>', `<instrument id="${instrument}"/><voice>`)
    const { mnx, losses } = convertParts(
      list,
      partOf('P1', [
        attributes(key(0)) +
          by('I1', HALF) +
          by('I2', QUARTER) +
          attributes(IN_B_FLAT) +
          by('I3', QUARTER),
      ]),
    )

    expect(mnx.parts).toHaveLength(3)
    expect(losses).toEqual([['unrepresentable:cross-part-key', 'key', 1]])
  })
})
