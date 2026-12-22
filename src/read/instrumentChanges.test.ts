// A player who changes instrument is one MusicXML part, with a new
// <transpose> or another <instrument> on its notes. MNX gives each instrument
// a part of its own, joins the parts with a performer, and draws them on one
// staff with staff changes.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../tests/support/convert.js'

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

describe('a part that cannot be split at its change of instrument', () => {
  const MESSAGE =
    'A part changes instrument where it cannot be split at a barline: a measure holds notes of ' +
    'two instruments, a mark runs from one to the other, or the part has more than 32 ' +
    'instruments. MNX gives each instrument a part of its own, and splitting such a part is not ' +
    'converted yet. The transposition in force at the first pitched note is written out; the ' +
    'notes sound as each instrument plays them.'

  const wedge = (type: string) =>
    `<direction><direction-type><wedge type="${type}"/></direction-type></direction>`

  test('is reported where a measure holds notes of both instruments', () => {
    const { mnx, losses, messages } = convert(HALF + attributes(IN_B_FLAT) + HALF, note('D'))

    expect(mnx.parts).toHaveLength(1)
    expect(losses).toEqual([['unsupported:transposition-change', 'transpose', 1]])
    expect(messages).toEqual([MESSAGE])
  })

  test.each([
    ['tie', '<tied type="start"/>', '<tied type="stop"/>'],
    ['slur', '<slur type="start"/>', '<slur type="stop"/>'],
  ])('is reported where a change is under a %s', (_, start, stop) => {
    const { mnx, losses } = convert(
      note('C', { notations: start }),
      attributes(IN_B_FLAT) + note('D', { notations: stop }),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses.map(([code]) => code)).toContain('unsupported:transposition-change')
  })

  test('is reported where a change is under a tie into a tuplet', () => {
    const { mnx } = convert(
      note('F', { notations: '<tied type="start"/>' }),
      attributes(IN_B_FLAT) + triplet('<tied type="stop"/>') + HALF,
    )

    expect(mnx.parts).toHaveLength(1)
  })

  test('is reported where a change is under a beam', () => {
    const eighth = (type: string) =>
      note('C')
        .replace('<duration>4', '<duration>0.5')
        .replace('<type>whole</type>', `<type>eighth</type><beam number="1">${type}</beam>`)
    const rest = (duration: string, type: string) =>
      `<note><rest/><duration>${duration}</duration><voice>1</voice><type>${type}</type></note>`
    const filled = rest('2', 'half') + rest('1', 'quarter')
    const { mnx, losses } = convert(
      filled + rest('0.5', 'eighth') + eighth('begin'),
      attributes(IN_B_FLAT) + eighth('end') + rest('0.5', 'eighth') + filled,
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses).toEqual([['unsupported:transposition-change', 'transpose', 2]])
  })

  test('is reported where a change is under the extender line of a lyric', () => {
    const lyric = (body: string) => `<lyric number="1">${body}</lyric></note>`
    const { mnx } = convert(
      note('C').replace(
        '</note>',
        lyric('<syllabic>single</syllabic><text>Ah</text><extend type="start"/>'),
      ),
      attributes(IN_B_FLAT) + note('D').replace('</note>', lyric('<extend type="stop"/>')),
    )

    expect(mnx.parts).toHaveLength(1)
  })

  test.each([
    ['hairpin', '<wedge type="crescendo"/>', '<wedge type="stop"/>'],
    ['octave shift', '<octave-shift type="down"/>', '<octave-shift type="stop"/>'],
  ])('is reported where a change is under a %s', (_, start, stop) => {
    const direction = (type: string) =>
      `<direction><direction-type>${type}</direction-type></direction>`
    const { mnx, losses } = convert(
      attributes('<clef><sign>G</sign><line>2</line></clef>') + direction(start) + note('C'),
      attributes(IN_B_FLAT) + note('D') + direction(stop),
    )

    expect(mnx.parts).toHaveLength(1)
    expect(losses).toEqual([['unsupported:transposition-change', 'transpose', 2]])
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

  test('is reported where a hairpin stops after a grace note of the next measure', () => {
    const grace = note('D')
      .replace('<note>', '<note><grace/>')
      .replace('<duration>4</duration>', '')
    const { mnx } = convert(
      wedge('crescendo') + note('C'),
      attributes(IN_B_FLAT) + grace + wedge('stop') + note('D'),
    )

    expect(mnx.parts).toHaveLength(1)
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
