// The id reference check every conversion output in a test goes through. One
// document names each kind of reference; each case breaks one of them.

import { describe, expect, test } from 'vitest'
import type { MNXDocument, MNXLyricsGlobal, MNXSequence, MNXTieTargetType } from '../src/index.js'
import {
  danglingReferences,
  jumpsWithoutOneDestination,
  misstatedTieTargets,
  staffNumbersPastParts,
  unorderedLyricLines,
} from './support/references.js'

const at = { fraction: [0, 1] as [number, number] }
const quarter = { base: 'quarter' as const }

function document(): MNXDocument {
  return {
    mnx: { version: 1 },
    global: {
      measures: [{ id: 'm1' }, { id: 'm2' }],
      sounds: { drum: { name: 'Drum' } },
      lyrics: { lineOrder: ['1', '2'] },
    },
    layouts: [
      {
        id: 'layout',
        content: [
          {
            type: 'group',
            labelRef: { target: 'P1' },
            content: [{ type: 'staff', sources: [{ part: 'P1', labelRef: { target: 'P1' } }] }],
          },
          { type: 'staff', labelRef: { target: 'P2' }, sources: [{ part: 'P2' }] },
        ],
      },
    ],
    parts: [
      {
        id: 'P1',
        kit: { snare: { staffPosition: 0, sound: 'drum' } },
        measures: [
          {
            beams: [
              { events: ['e1', 'e2', 'e3'], beams: [{ events: ['e1'] }, { events: ['e3'] }] },
            ],
            arpeggios: [{ position: at, span: { start: 'n1', end: 'k1' } }],
            nonArpeggios: [{ position: at, span: { start: 'n1', end: 'n2' } }],
            dynamics: [
              { type: 'immediate', position: at, value: 'f' },
              {
                type: 'gradual',
                position: at,
                end: { measure: 'm2', position: at },
                wedgeType: 'increasing',
              },
            ],
            ottavas: [{ position: at, end: { measure: 'm2', position: at }, value: 1 }],
            sequences: [
              {
                content: [
                  {
                    id: 'e1',
                    duration: quarter,
                    slurs: [{ target: 'e3' }],
                    // An extender line may end under an event of another part.
                    lyrics: { lines: { '1': { text: 'la', extender: { target: 'e9' } } } },
                    notes: [
                      { id: 'n1', pitch: { step: 'C', octave: 4 }, ties: [{ target: 'n3' }] },
                    ],
                  },
                  {
                    type: 'tuplet',
                    inner: { duration: quarter, multiple: 3 },
                    outer: { duration: quarter, multiple: 2 },
                    content: [
                      {
                        id: 'e2',
                        duration: quarter,
                        notes: [{ id: 'n2', pitch: { step: 'D', octave: 4 } }],
                        kitNotes: [{ id: 'k1', kitComponent: 'snare', ties: [{ target: 'k2' }] }],
                      },
                    ],
                  },
                  { type: 'space', duration: [1, 4] },
                ],
              },
            ],
          },
          {
            sequences: [
              {
                content: [
                  {
                    id: 'e3',
                    duration: quarter,
                    notes: [{ id: 'n3', pitch: { step: 'C', octave: 4 }, ties: [{ lv: true }] }],
                    kitNotes: [{ id: 'k2', kitComponent: 'snare' }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'P2',
        measures: [
          {
            sequences: [
              {
                content: [
                  {
                    id: 'e9',
                    duration: quarter,
                    notes: [{ id: 'n9', pitch: { step: 'E', octave: 4 } }],
                  },
                ],
              },
            ],
          },
          { sequences: [] },
        ],
      },
    ],
    scores: [
      {
        name: 'Score',
        layout: 'layout',
        multimeasureRests: [{ start: 'm1', duration: 2 }],
        pages: [{ systems: [{ measure: 'm1' }] }],
      },
    ],
  }
}

/** The first measure of the first part, which holds most of the references. */
function first(mnx: MNXDocument): MNXDocument['parts'][number]['measures'][number] {
  const measure = mnx.parts[0]?.measures[0]
  if (measure === undefined) throw new Error('The document has no first measure.')
  return measure
}

function second(mnx: MNXDocument): MNXDocument['parts'][number]['measures'][number] {
  const measure = mnx.parts[0]?.measures[1]
  if (measure === undefined) throw new Error('The document has no second measure.')
  return measure
}

test('a document whose every reference leads somewhere has none dangling', () => {
  expect(danglingReferences(document())).toEqual([])
})

describe('reports a reference that leads nowhere', () => {
  const cases: readonly [string, (mnx: MNXDocument) => void, string][] = [
    [
      'a beam naming an event of an earlier measure',
      (mnx) => {
        second(mnx).beams = [{ events: ['e3', 'e1'] }]
      },
      'part 1 measure 2 beam names "e1"',
    ],
    [
      'a beam naming an event of another part',
      (mnx) => {
        first(mnx).beams = [{ events: ['e1', 'e9'] }]
      },
      'part 1 measure 1 beam names "e9"',
    ],
    [
      'a beam starting in a later measure',
      (mnx) => {
        first(mnx).beams = [{ events: ['e3'] }]
      },
      'part 1 measure 1 beam start names "e3"',
    ],
    [
      'a secondary beam',
      (mnx) => {
        first(mnx).beams = [{ events: ['e1', 'e2'], beams: [{ events: ['x'] }] }]
      },
      'part 1 measure 1 beam names "x"',
    ],
    [
      'an arpeggio naming a note of another measure',
      (mnx) => {
        first(mnx).arpeggios = [{ position: at, span: { start: 'n1', end: 'n3' } }]
      },
      'part 1 measure 1 arpeggio end names "n3"',
    ],
    [
      'the start of a chord struck together',
      (mnx) => {
        first(mnx).nonArpeggios = [{ position: at, span: { start: 'e1', end: 'n2' } }]
      },
      'part 1 measure 1 arpeggio start names "e1"',
    ],
    [
      'a hairpin end',
      (mnx) => {
        first(mnx).dynamics = [
          {
            type: 'gradual',
            position: at,
            end: { measure: 'm9', position: at },
            wedgeType: 'increasing',
          },
        ]
      },
      'part 1 measure 1 hairpin end names "m9"',
    ],
    [
      'an octave shift end',
      (mnx) => {
        first(mnx).ottavas = [{ position: at, end: { measure: 'm9', position: at }, value: 1 }]
      },
      'part 1 measure 1 octave shift end names "m9"',
    ],
    [
      'a slur naming a note rather than an event',
      (mnx) => {
        const event = first(mnx).sequences[0]?.content[0]
        if (event && !('content' in event) && event.type !== 'space')
          event.slurs = [{ target: 'n3' }]
      },
      'part 1 measure 1 slur names "n3"',
    ],
    [
      'a tie naming a kit note',
      (mnx) => {
        const event = first(mnx).sequences[0]?.content[0]
        const note = event && 'notes' in event ? event.notes?.[0] : undefined
        if (note) note.ties = [{ target: 'k2' }]
      },
      'part 1 measure 1 tie names "k2"',
    ],
    [
      'a slur naming an event of another part',
      (mnx) => {
        const event = first(mnx).sequences[0]?.content[0]
        if (event && 'slurs' in event) event.slurs = [{ target: 'e9' }]
      },
      'part 1 measure 1 slur names "e9"',
    ],
    [
      'a tie naming a note of another part',
      (mnx) => {
        const event = first(mnx).sequences[0]?.content[0]
        const note = event && 'notes' in event ? event.notes?.[0] : undefined
        if (note) note.ties = [{ target: 'n9' }]
      },
      'part 1 measure 1 tie names "n9"',
    ],
    [
      'a lyric line the document does not order',
      (mnx) => {
        mnx.global.lyrics = { lineOrder: ['2'] }
      },
      'part 1 measure 1 lyric line names "1"',
    ],
    [
      'a lyric extender naming a note rather than an event',
      (mnx) => {
        const event = first(mnx).sequences[0]?.content[0]
        if (event && 'lyrics' in event) {
          event.lyrics = { lines: { '1': { text: 'la', extender: { target: 'n1' } } } }
        }
      },
      'part 1 measure 1 lyric extender names "n1"',
    ],
    [
      'a lyric extender ending before the lyric',
      (mnx) => {
        const event = second(mnx).sequences[0]?.content[0]
        if (event && !('content' in event) && event.type !== 'space') {
          event.lyrics = { lines: { '1': { text: 'la', extender: { target: 'e1' } } } }
        }
      },
      'part 1 measure 2 lyric extender names "e1"',
    ],
    [
      'a staff naming a part, outside a group',
      (mnx) => {
        const staff = mnx.layouts?.[0]?.content[1]
        if (staff?.type === 'staff') staff.sources = [{ part: 'P3' }]
      },
      'layout layout staff names "P3"',
    ],
    [
      'a kit note naming a component the kit lacks',
      (mnx) => {
        const second = mnx.parts[0]?.measures[1]?.sequences[0]?.content[0]
        if (second && 'kitNotes' in second) second.kitNotes = [{ id: 'k2', kitComponent: 'tom' }]
      },
      'part 1 measure 2 kit note names "tom"',
    ],
    [
      'a kit note tie naming a note',
      (mnx) => {
        const second = mnx.parts[0]?.measures[1]?.sequences[0]?.content[0]
        if (second && 'kitNotes' in second) {
          second.kitNotes = [{ id: 'k2', kitComponent: 'snare', ties: [{ target: 'n1' }] }]
        }
      },
      'part 1 measure 2 kit note tie names "n1"',
    ],
    [
      'a kit component naming a sound the score lacks',
      (mnx) => {
        mnx.global.sounds = {}
      },
      'part 1 kit component snare sound names "drum"',
    ],
    [
      'a staff naming a part, inside a group',
      (mnx) => {
        const group = mnx.layouts?.[0]?.content[0]
        const staff = group?.type === 'group' ? group.content[0] : undefined
        if (staff?.type === 'staff') staff.sources = [{ part: 'P3' }]
      },
      'layout layout staff names "P3"',
    ],
    [
      'a staff group label naming a part',
      (mnx) => {
        const group = mnx.layouts?.[0]?.content[0]
        if (group) group.labelRef = { target: 'P9' }
      },
      'layout layout group label names "P9"',
    ],
    [
      'a staff label naming a part',
      (mnx) => {
        const staff = mnx.layouts?.[0]?.content[1]
        if (staff) staff.labelRef = { target: 'P9' }
      },
      'layout layout staff label names "P9"',
    ],
    [
      'a staff source label naming a part',
      (mnx) => {
        const group = mnx.layouts?.[0]?.content[0]
        const source = group?.type === 'group' ? group.content[0] : undefined
        if (source?.type === 'staff') source.sources = [{ part: 'P1', labelRef: { target: 'P9' } }]
      },
      'layout layout staff source label names "P9"',
    ],
    [
      'a score naming a layout',
      (mnx) => {
        mnx.layouts = [{ content: [] }]
      },
      'score 1 layout names "layout"',
    ],
    [
      'a multi-measure rest start',
      (mnx) => {
        const score = mnx.scores?.[0]
        if (score) score.multimeasureRests = [{ start: 'm9', duration: 2 }]
      },
      'score 1 multi-measure rest names "m9"',
    ],
    [
      'a system start',
      (mnx) => {
        const score = mnx.scores?.[0]
        if (score) score.pages = [{ systems: [{ measure: 'm9' }] }]
      },
      'score 1 system names "m9"',
    ],
  ]

  test.each(cases)('%s', (_name, breaks, reported) => {
    const mnx = document()
    breaks(mnx)
    expect(danglingReferences(mnx)).toEqual([reported])
  })
})

describe('the verse lines a document sings and the order it gives them', () => {
  function singing(
    lines: readonly string[],
    lineOrder?: MNXLyricsGlobal['lineOrder'],
  ): MNXDocument {
    return {
      mnx: { version: 1 },
      global: { measures: [{}], ...(lineOrder ? { lyrics: { lineOrder } } : {}) },
      parts: [
        {
          measures: [
            {
              sequences: [
                {
                  content: lines.map((line) => ({
                    type: 'event' as const,
                    duration: quarter,
                    rest: {},
                    lyrics: { lines: { [line]: { text: 'la' } } },
                  })),
                },
              ],
            },
          ],
        },
      ],
    }
  }

  test.each<[string, MNXDocument]>([
    ['one line with no order', singing(['1'])],
    ['two lines in an order naming both', singing(['1', '2'], ['2', '1'])],
  ])('agree for %s', (_name, mnx) => {
    expect(unorderedLyricLines(mnx)).toEqual([])
  })

  test('part ways where two lines are sung and none ordered', () => {
    expect(unorderedLyricLines(singing(['1', '2']))).toEqual([
      '2 verse lines are sung, and none ordered',
    ])
  })

  test('part ways where the order names a line nothing sings', () => {
    expect(unorderedLyricLines(singing(['1', '2'], ['1', '2', '3']))).toEqual([
      'the order names line "3", which nothing sings',
    ])
  })
})

describe('the staff numbers a document names', () => {
  function onStaves(staves: number | undefined, staff: number, sourceStaff: number): MNXDocument {
    return {
      mnx: { version: 1 },
      global: { measures: [{}] },
      layouts: [
        {
          id: 'layout',
          content: [{ type: 'staff', sources: [{ part: 'P1', staff: sourceStaff }] }],
        },
      ],
      parts: [
        {
          id: 'P1',
          ...(staves === undefined ? {} : { staves }),
          measures: [
            {
              clefs: [{ clef: { sign: 'F', staffPosition: 2 }, staff }],
              dynamics: [
                {
                  type: 'gradual',
                  position: at,
                  end: { measure: 'm1', position: at },
                  wedgeType: 'increasing',
                  staffEnd: staff,
                },
              ],
              sequences: [{ staff, content: [{ duration: quarter, rest: {} }] }],
            },
          ],
        },
      ],
    }
  }

  test('says nothing where every number is one of its part staves', () => {
    expect(staffNumbersPastParts(onStaves(2, 2, 2))).toEqual([])
  })

  test('reports every number past the staves of its part', () => {
    expect(staffNumbersPastParts(onStaves(undefined, 2, 2))).toEqual([
      'part 1 names staff 2 of 1',
      'part 1 names staff 2 of 1',
      'part 1 names staff 2 of 1',
      'layout layout names staff 2 of part P1',
    ])
  })
})

describe('the objects the jumps of a document go to', () => {
  const measures = (...marks: object[]): MNXDocument => ({
    mnx: { version: 1 },
    global: { measures: marks },
    parts: [],
  })
  const segno = { segno: { location: at } }
  const coda = { coda: { location: at } }
  const fine = { fine: { location: at } }
  const jump = (type: string) => ({ jump: { location: at, type } })

  test('says nothing where each object a jump goes to is held once', () => {
    expect(
      jumpsWithoutOneDestination(
        measures(segno, { ...jump('toCoda'), ...fine }, jump('dsAlCoda'), coda, jump('dc')),
      ),
    ).toEqual([])
  })

  test('says nothing of several objects no jump goes to', () => {
    expect(jumpsWithoutOneDestination(measures(segno, segno, coda, coda, fine, fine))).toEqual([])
  })

  test('reports a jump to an object held none or several times', () => {
    expect(
      jumpsWithoutOneDestination(measures(fine, fine, jump('dsAlFine'), jump('toCoda'))),
    ).toEqual([
      'the dsAlFine jump in measure 3 goes to a segno, and the document holds 0',
      'the dsAlFine jump in measure 3 goes to a fine, and the document holds 2',
      'the toCoda jump in measure 4 goes to a coda, and the document holds 0',
    ])
  })
})

describe('where the ties of a document end', () => {
  const pitch = { step: 'C' as const, octave: 4 }
  const rest = { duration: quarter, rest: {} }
  const start = (target: string, targetType?: MNXTieTargetType) => ({
    duration: quarter,
    notes: [{ pitch, ties: [{ target, ...(targetType ? { targetType } : {}) }] }],
  })
  const stop = { duration: quarter, notes: [{ id: 'end', pitch }] }
  const documentOf = (...sequences: MNXSequence[]): MNXDocument => ({
    mnx: { version: 1 },
    global: { measures: [{}] },
    parts: [{ measures: [{ sequences }] }],
  })

  test('says nothing where each type fits', () => {
    expect(misstatedTieTargets(documentOf({ content: [start('end', 'nextNote'), stop] }))).toEqual(
      [],
    )
    expect(misstatedTieTargets(documentOf({ content: [start('end'), rest, stop] }))).toEqual([])
    expect(
      misstatedTieTargets(
        documentOf(
          { voice: '1', content: [start('end', 'crossVoice')] },
          { voice: '2', content: [rest, stop] },
        ),
      ),
    ).toEqual([])
  })

  test('reports each type that does not fit', () => {
    const where = 'part 1 measure 1 tie to "end" states'
    expect(misstatedTieTargets(documentOf({ content: [start('end'), stop] }))).toEqual([
      `${where} none, and ends 1 events on`,
    ])
    expect(
      misstatedTieTargets(documentOf({ content: [start('end', 'nextNote'), rest, stop] })),
    ).toEqual([`${where} nextNote, and ends 2 events on`])
    expect(
      misstatedTieTargets(
        documentOf({ voice: '1', content: [start('end')] }, { voice: '2', content: [stop] }),
      ),
    ).toEqual([`${where} none, and ends in another voice`])
  })
})
