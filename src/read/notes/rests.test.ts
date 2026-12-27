// A rest can be pinned to a height on the staff with <display-step> and
// <display-octave>, read against the clef in force. MNX states that height as
// rest.staffPosition, staff steps from the middle line, the same count the
// clef itself is placed by.

import { readFailure, readValid } from '../../../tests/support/read.js'
import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { WarningCollector } from '../shared/collector.js'
import { convertMusicXML } from '../../index.js'

const TREBLE = '<clef><sign>G</sign><line>2</line></clef>'

function inMeasure(body: string, clef = TREBLE): string {
  return (
    '<score-partwise><part id="P1"><measure number="1">' +
    `<attributes><divisions>4</divisions>${clef}</attributes>` +
    `${body}</measure></part></score-partwise>`
  )
}

function displayRest(step: string, octave: number): string {
  return (
    `<note><rest><display-step>${step}</display-step>` +
    `<display-octave>${String(octave)}</display-octave></rest>` +
    '<duration>4</duration><type>quarter</type></note>'
  )
}

function firstEvent(source: string) {
  const warnings = new WarningCollector()
  const score = readValid(source, warnings)
  const item = score.parts[0]?.measures[0]?.sequences[0]?.content[0]
  return { item, warnings: warnings.list() }
}

describe('a rest placed on the staff', () => {
  test('places a rest on the treble clef by its display pitch', () => {
    // G4 sits on the second line of a treble staff, two steps below the middle.
    const { item, warnings } = firstEvent(inMeasure(displayRest('G', 4)))

    expect(item).toMatchObject({ body: { kind: 'rest', staffPosition: -2 } })
    expect(warnings).toEqual([])
  })

  test('reads the middle line as position zero', () => {
    // B4 sits on the middle line of a treble staff.
    const { item } = firstEvent(inMeasure(displayRest('B', 4)))

    expect(item).toMatchObject({ body: { kind: 'rest', staffPosition: 0 } })
  })

  test('places a rest on the bass clef', () => {
    // D3 sits on the middle line of a bass staff.
    const { item } = firstEvent(
      inMeasure(displayRest('D', 3), '<clef><sign>F</sign><line>4</line></clef>'),
    )

    expect(item).toMatchObject({ body: { kind: 'rest', staffPosition: 0 } })
  })

  test('places a rest on a C clef by the line the clef sits on', () => {
    // An alto clef puts C4 on the middle line; a tenor clef, on the fourth line.
    const alto = firstEvent(
      inMeasure(displayRest('C', 4), '<clef><sign>C</sign><line>3</line></clef>'),
    )
    const tenor = firstEvent(
      inMeasure(displayRest('C', 4), '<clef><sign>C</sign><line>4</line></clef>'),
    )

    expect(alto.item).toMatchObject({ body: { kind: 'rest', staffPosition: 0 } })
    expect(tenor.item).toMatchObject({ body: { kind: 'rest', staffPosition: 2 } })
  })

  // Exporters state the height in the octave the clef sounds, as they state
  // pitches: B3 is the middle line of a treble-8 staff, as of a bass-8va
  // staff's D4.
  test.each([
    ['treble-8', 'G', 2, -1, 'B', 3],
    ['bass-8va', 'F', 4, 1, 'D', 4],
  ])(
    'reads a rest under a %s clef in the octave the clef sounds',
    (_name, sign, line, change, step, octave) => {
      const clef =
        `<clef><sign>${sign}</sign><line>${String(line)}</line>` +
        `<clef-octave-change>${String(change)}</clef-octave-change></clef>`
      const { item, warnings } = firstEvent(inMeasure(displayRest(step, octave), clef))

      expect(item).toMatchObject({ body: { kind: 'rest', staffPosition: 0 } })
      expect(warnings).toEqual([])
    },
  )

  test('follows a clef that changes partway through the measure', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      inMeasure(
        '<note><pitch><step>C</step><octave>4</octave></pitch>' +
          '<duration>4</duration><type>quarter</type></note>' +
          '<attributes><clef><sign>F</sign><line>4</line></clef></attributes>' +
          displayRest('D', 3),
      ),
      warnings,
    )
    // The second event is the display rest, read against the bass clef the
    // mid-measure <attributes> put in force: D3 is the bass staff's middle line.
    const rest = score.parts[0]?.measures[0]?.sequences[0]?.content[1]

    expect(rest).toMatchObject({ body: { kind: 'rest', staffPosition: 0 } })
  })

  test('leaves a plain rest without a position', () => {
    const { item, warnings } = firstEvent(
      inMeasure('<note><rest/><duration>4</duration><type>quarter</type></note>'),
    )

    expect(item).toMatchObject({ body: { kind: 'rest', staffPosition: undefined } })
    expect(warnings).toEqual([])
  })

  // A height needs both halves to place. A rest that states only one is
  // reported, because the source meant to place it and the place cannot be
  // worked out.
  test.each([
    ['a step and no octave', '<display-step>G</display-step>', 'display-step'],
    ['an octave and no step', '<display-octave>4</display-octave>', 'display-octave'],
  ])('reports a rest stating %s', (_what, half, stated) => {
    const { item, warnings } = firstEvent(
      inMeasure(`<note><rest>${half}</rest><duration>4</duration><type>quarter</type></note>`),
    )

    expect(item).toMatchObject({ body: { kind: 'rest', staffPosition: undefined } })
    expect(warnings.map((w) => w.element)).toEqual([stated])
    expect(warnings[0]?.message).toContain('needs both')
  })

  test('writes a rest position the spec schema accepts', () => {
    const { mnx } = convertValid(inMeasure(displayRest('G', 4)))
    const event = mnx.parts[0]?.measures[0]?.sequences[0]?.content[0]

    expect(event).toMatchObject({ rest: { staffPosition: -2 } })
  })

  // A rest that fills its measure becomes MNX's full-measure rest, which
  // carries a staffPosition of its own, so its display height is placed there.
  test('places a display height on a rest that fills its measure', () => {
    const source = inMeasure(
      '<note><rest measure="yes"><display-step>G</display-step>' +
        '<display-octave>4</display-octave></rest><duration>4</duration></note>',
    )
    const warnings = new WarningCollector()
    const score = readValid(source, warnings)

    expect(score.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toMatchObject({
      staffPosition: -2,
    })
    expect(warnings.list()).toEqual([])
  })

  test('writes a full-measure rest height the spec schema accepts', () => {
    const { mnx } = convertValid(
      inMeasure(
        '<note><rest measure="yes"><display-step>G</display-step>' +
          '<display-octave>4</display-octave></rest><duration>4</duration></note>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({ staffPosition: -2 })
  })
})

// MNX states a rest that fills a measure on the sequence, not as an event in
// it, so the voice's sequence is where that rest is written. A sequence with
// empty content is therefore the rest itself.
describe('a voice holding only a rest that fills its measure', () => {
  test('writes the rest on a sequence with no content', () => {
    const { mnx, warnings } = convertValid(
      inMeasure('<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>'),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
      { voice: '1', content: [], fullMeasure: {} },
    ])
    expect(warnings).toEqual([])
  })

  // With no length to hold against the voice, the mark is taken as written
  // rather than checked once the voice is whole.
  test('writes a marked rest stating no <duration> on the sequence', () => {
    const { mnx } = convertValid(
      inMeasure('<note><rest measure="yes"/><type>whole</type><voice>1</voice></note>'),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
      { voice: '1', content: [], fullMeasure: { visualDuration: { base: 'whole' } } },
    ])
  })

  // The resting voice sits beside a sounding one. Without the sequence, the
  // measure would say the voice is not there, not that it rests.
  test('keeps the resting voice beside a sounding one', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
          '<type>quarter</type><voice>1</voice></note>' +
          '<backup><duration>4</duration></backup>' +
          '<note><rest measure="yes"/><duration>4</duration><voice>2</voice></note>',
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences.map((sequence) => [
        sequence.voice,
        sequence.content.length,
        sequence.fullMeasure !== undefined,
      ]),
    ).toEqual([
      ['1', 1, false],
      ['2', 0, true],
    ])
    expect(warnings).toEqual([])
  })

  // MNX's rest on the sequence carries no marking, and a rest event does. A
  // rest a note value can write stays an event to keep the mark, as it does
  // for a lyric.
  test('keeps a marked rest an event where a note value can write it', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
          '<notations><articulations><accent/></articulations></notations></note>',
      ),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toEqual([
      expect.objectContaining({ duration: { base: 'quarter' }, markings: { accent: {} } }),
    ])
    expect(warnings).toEqual([])
  })

  test('keeps both marks of a rest with a fermata and a staccato', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
          '<notations><fermata/><articulations><staccato/></articulations></notations></note>',
      ),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toEqual([
      expect.objectContaining({ markings: { staccato: {} }, fermata: {} }),
    ])
    expect(warnings).toEqual([])
  })

  test('keeps a marked rest an event beside another voice', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration>' +
          '<type>quarter</type><voice>1</voice></note>' +
          '<backup><duration>4</duration></backup>' +
          '<note><rest measure="yes"/><duration>4</duration><voice>2</voice>' +
          '<notations><articulations><accent/></articulations></notations></note>',
      ),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[1]

    expect(sequence?.voice).toBe('2')
    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toEqual([expect.objectContaining({ markings: { accent: {} } })])
    expect(warnings).toEqual([])
  })

  // A mark with no MNX marking leaves nothing for the event to keep, so the
  // rest stays on the sequence and the mark is reported.
  test.each([
    ['fingering', '<technical><fingering>1</fingering></technical>'],
    ['tremolo', '<ornaments><tremolo type="unmeasured">3</tremolo></ornaments>'],
  ])('reports a %s on a rest left on the sequence', (element, notations) => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
          `<notations>${notations}</notations></note>`,
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({})
    expect(warnings.map((warning) => warning.element)).toEqual([element])
  })

  // MNX's rest on the sequence carries no stem either, so a stem keeps the
  // rest an event whether or not the source states the value it is drawn as.
  test.each([
    ['states no value', ''],
    ['states its value', '<type>quarter</type>'],
  ])('keeps a stemmed rest an event where the source %s', (_, type) => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        `<note><rest measure="yes"/><duration>4</duration><voice>1</voice>${type}` +
          '<stem>down</stem></note>',
      ),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toEqual([
      { duration: { base: 'quarter' }, rest: {}, stemDirection: 'down' },
    ])
    expect(warnings).toEqual([])
  })

  test('leaves a rest under a beam on the sequence', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
          '<beam number="1">begin</beam></note>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({})
    expect(warnings).toEqual([])
  })

  // A rest is drawn with no stem, so a stem of none on one states nothing.
  test('reads a stem of none on a rest a marking keeps an event as losing nothing', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><rest measure="yes"/><duration>4</duration><voice>1</voice><stem>none</stem>' +
          '<notations><articulations><accent/></articulations></notations></note>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.content).toEqual([
      { duration: { base: 'quarter' }, rest: {}, markings: { accent: {} } },
    ])
    expect(warnings).toEqual([])
  })

  test.each([
    ['none', []],
    ['double', ['unrepresentable:stem-direction']],
  ])('leaves a rest with a stem of %s on the sequence', (stem, lost) => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
          `<stem>${stem}</stem></note>`,
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({})
    expect(warnings.map((warning) => warning.code)).toEqual(lost)
  })

  test('reports the stem of a rest no note value can write', () => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions><time><beats>5</beats><beat-type>4</beat-type>' +
        '</time></attributes>' +
        '<note><rest measure="yes"/><duration>20</duration><voice>1</voice>' +
        '<stem>up</stem></note>' +
        '</measure></part></score-partwise>',
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({})
    expect(warnings.map((warning) => [warning.code, warning.element])).toEqual([
      ['unrepresentable:element', 'stem'],
    ])
  })

  test('reports the marking of a rest no note value can write', () => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions><time><beats>5</beats><beat-type>4</beat-type>' +
        '</time></attributes>' +
        '<note><rest measure="yes"/><duration>20</duration><voice>1</voice>' +
        '<notations><articulations><accent/></articulations></notations></note>' +
        '</measure></part></score-partwise>',
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({})
    expect(warnings.map((warning) => [warning.code, warning.element])).toEqual([
      ['unrepresentable:element', 'accent'],
    ])
  })
})

// A rest filling the measure that stays an event to keep what it carries
// still rests the measure, so the voice treats what follows it as it would
// for the sequence's own rest.
describe('a rest filling the measure kept as an event', () => {
  const grace =
    '<note><grace/><pitch><step>D</step><octave>5</octave></pitch>' +
    '<type>quarter</type><voice>1</voice></note>'
  const keptRests = [
    [
      'a marking',
      '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
        '<notations><articulations><accent/></articulations></notations></note>',
    ],
    [
      'a stem',
      '<note><rest measure="yes"/><duration>4</duration><voice>1</voice><stem>up</stem></note>',
    ],
    [
      'a lyric',
      '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
        '<lyric><text>la</text></lyric></note>',
    ],
    [
      'grace notes after it',
      '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>' + grace,
    ],
  ]
  const shortRest = '<note><rest/><duration>2</duration><voice>1</voice><type>eighth</type></note>'

  test.each(keptRests)('drops an extra rest after a rest with %s, reporting it', (_, rest) => {
    const { mnx, warnings } = convertValid(inMeasure(rest + shortRest))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.content.flatMap((item) => ('type' in item ? [] : [item.duration]))).toEqual([
      { base: 'quarter' },
    ])
    expect(warnings.map((warning) => warning.code)).toEqual(['redundant:rest'])
  })

  const refusal = (source: string) => {
    try {
      convertMusicXML(source)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return ''
  }

  test.each(keptRests)('refuses a note after a rest with %s', (_, rest) => {
    expect(
      refusal(
        inMeasure(
          rest +
            '<note><pitch><step>C</step><octave>5</octave></pitch><duration>2</duration>' +
            '<voice>1</voice><type>eighth</type></note>',
        ),
      ),
    ).toContain('both a rest that fills the measure and notes in it')
  })

  test.each(keptRests.slice(0, 3))('refuses a rest with %s after a note', (_, rest) => {
    expect(
      refusal(
        inMeasure(
          '<note><pitch><step>C</step><octave>5</octave></pitch><duration>2</duration>' +
            '<voice>1</voice><type>eighth</type></note>' +
            rest,
        ),
      ),
    ).toContain('both a rest that fills the measure and notes in it')
  })

  // A slur ending on the rest keeps a marked rest stating its value from
  // being read as an ordinary rest. The bracket it opens holds nothing yet,
  // so the bracket, not notes, is what refuses it.
  test('refuses a rest a slur ends on that opens a tuplet', () => {
    expect(
      refusal(
        inMeasure(
          '<note><rest measure="yes"/><duration>4</duration><voice>1</voice><type>quarter</type>' +
            '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
            '</time-modification><notations><tuplet type="start"/><slur type="stop"/>' +
            '</notations></note>',
        ),
      ),
    ).toContain('A rest that fills the measure is inside a <tuplet>.')
  })

  // Notes laid over the rest after a <backup> are a second line of the voice,
  // as they are over the sequence's own rest.
  test.each(keptRests)('lays notes over a rest with %s into a line of their own', (_, rest) => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        rest +
          '<backup><duration>4</duration></backup>' +
          '<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration>' +
          '<voice>1</voice><type>quarter</type></note>',
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences.map((sequence) =>
        sequence.content.flatMap((item) => ('type' in item ? [] : [item.rest !== undefined])),
      ),
    ).toEqual([[true], [false]])
    expect(warnings.map((warning) => warning.code)).toEqual(['inconsistent:voice'])
  })

  // A rest that states its value is checked once the voice is whole, so notes
  // after it make it an ordinary rest rather than the measure's.
  test('converts notes after a stemmed rest that states its value', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
          '<type>quarter</type><stem>up</stem></note>' +
          '<note><pitch><step>C</step><octave>5</octave></pitch><duration>2</duration>' +
          '<voice>1</voice><type>eighth</type></note>',
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences[0]?.content.flatMap((item) =>
        'type' in item ? [] : [item.duration],
      ),
    ).toEqual([{ base: 'quarter' }, { base: 'eighth' }])
    expect(warnings).toEqual([])
  })

  // A second rest filling the measure is refused whatever it carries, as it
  // is where neither carries anything.
  test.each([
    ['a plain rest', '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>'],
    ...keptRests,
  ])('refuses a marked rest filling the measure after %s', (_, rest) => {
    expect(
      refusal(
        inMeasure(
          rest +
            '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
            '<notations><articulations><staccato/></articulations></notations></note>',
        ),
      ),
    ).toContain('more than one rest that fills the measure')
  })
})

// A voice can rest its measure in one sequence and sing in another laid over
// it. A rest among that sequence's notes is part of its music, not silence
// over the measure rest.
describe('a rest in a line laid over a measure rest', () => {
  const measureRest = (body = '') =>
    `<note><rest measure="yes"/><duration>16</duration><voice>1</voice>${body}</note>` +
    '<backup><duration>16</duration></backup>'
  const halfRest = '<note><rest/><duration>8</duration><voice>1</voice><type>half</type></note>'
  const halfNote =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration>' +
    '<voice>1</voice><type>half</type></note>'
  const secondLine = (source: string) => {
    const { mnx, warnings } = convertValid(inMeasure(source))
    const content = mnx.parts[0]?.measures[0]?.sequences[1]?.content ?? []
    return {
      kinds: content.map((item) => ('type' in item ? item.type : 'rest' in item ? 'rest' : 'note')),
      codes: warnings.map((warning) => warning.code),
    }
  }

  test.each([
    ['on the sequence, before the note', measureRest() + halfRest + halfNote, ['rest', 'note']],
    ['on the sequence, after the note', measureRest() + halfNote + halfRest, ['note', 'rest']],
    [
      'kept as an event for its lyric',
      measureRest('<lyric><text>la</text></lyric>') + halfRest + halfNote,
      ['rest', 'note'],
    ],
    [
      'in a voice named with spaces around it',
      (measureRest() + halfRest + halfNote).replaceAll('<voice>1</voice>', '<voice> 1 </voice>'),
      ['rest', 'note'],
    ],
    [
      'in a voice with no name',
      (measureRest() + halfRest + halfNote).replaceAll('<voice>1</voice>', ''),
      ['rest', 'note'],
    ],
  ])('keeps the rest beside a measure rest %s', (_, source, kinds) => {
    expect(secondLine(source)).toEqual({ kinds, codes: ['inconsistent:voice'] })
  })

  test('keeps a measure rest written back over the notes of its voice as a line', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration>' +
          '<voice>1</voice><type>whole</type></note>' +
          '<backup><duration>16</duration></backup>' +
          '<note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>',
      ),
    )
    const sequences = mnx.parts[0]?.measures[0]?.sequences

    expect(sequences?.map((sequence) => sequence.fullMeasure)).toEqual([undefined, {}])
    expect(warnings.map((w) => w.code)).toEqual(['inconsistent:voice'])
  })

  // Written straight after the measure rest, with no <backup>, the rest falls
  // in the line that rests the measure, whatever the other line sings.
  test('drops a rest after the measure rest in its own line', () => {
    const source =
      '<note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>' +
      halfRest +
      '<backup><duration>24</duration></backup>' +
      halfNote

    expect(secondLine(source)).toEqual({
      kinds: ['note'],
      codes: ['redundant:rest', 'inconsistent:voice'],
    })
  })

  // Another voice sounding a note says nothing about this one.
  test('drops a rest over the measure rest where only another voice sounds', () => {
    const otherVoice = halfNote.replace('<voice>1</voice>', '<voice>2</voice>')
    const { mnx, warnings } = convertValid(inMeasure(measureRest() + halfRest + otherVoice))

    expect(mnx.parts[0]?.measures[0]?.sequences.map((sequence) => sequence.voice)).toEqual([
      '1',
      '2',
    ])
    expect(warnings.map((warning) => warning.code)).toEqual(['redundant:rest'])
  })

  // A chord member sounds in its chord's voice, whatever voice it names.
  describe('where only a chord member of another voice names this one', () => {
    const otherChord = (memberVoice: string) =>
      halfNote.replace('<voice>1</voice>', '<voice>2</voice>') +
      halfNote
        .replace('<note>', '<note><chord/>')
        .replace('<step>C</step>', '<step>E</step>')
        .replace('<voice>1</voice>', memberVoice)
    const voices = (source: string) => {
      const { mnx, warnings } = convertValid(inMeasure(source))
      return {
        voices: mnx.parts[0]?.measures[0]?.sequences.map((sequence) => sequence.voice),
        codes: warnings.map((warning) => warning.code),
      }
    }

    test('drops the rest where the member names it', () => {
      expect(voices(measureRest() + halfRest + otherChord('<voice>1</voice>'))).toEqual({
        voices: ['1', '2'],
        codes: ['redundant:rest', 'inconsistent:voice'],
      })
    })

    test('drops the rest where the member and the rest both name no voice', () => {
      const unnamed = (measureRest() + halfRest).replaceAll('<voice>1</voice>', '')
      expect(voices(unnamed + otherChord(''))).toEqual({
        voices: [undefined, '2'],
        codes: ['missing:voice', 'redundant:rest'],
      })
    })
  })

  // A grace note sounds too, and ornaments the rest after it.
  test('keeps the rests around a grace note laid over the measure rest', () => {
    const grace =
      '<note><grace/><pitch><step>D</step><octave>5</octave></pitch>' +
      '<voice>1</voice><type>eighth</type></note>'

    expect(secondLine(measureRest() + halfRest + grace + halfRest)).toEqual({
      kinds: ['rest', 'grace', 'rest'],
      codes: ['inconsistent:voice'],
    })
  })
})

describe('a rest dropped over a measure rest', () => {
  const measureRest =
    '<note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>' +
    '<backup><duration>16</duration></backup>'
  const wholeRest = (body: string, hidden = false) =>
    `<note${hidden ? ' print-object="no"' : ''}><rest/><duration>16</duration>` +
    `<voice>1</voice><type>whole</type>${body}</note>`
  const lost = (source: string) => {
    const { mnx, warnings } = convertValid(inMeasure(source))
    return {
      sequences: mnx.parts[0]?.measures[0]?.sequences,
      lost: warnings.map((w) => [w.code, w.element]),
    }
  }

  test('says the rest is written over the measure rest', () => {
    const { warnings } = convertValid(
      inMeasure(measureRest + wholeRest('<notations><fermata/></notations>')),
    )

    expect(warnings.map((w) => w.message)).toEqual([
      'A rest is written over a rest that already fills the measure in the same voice. The ' +
        'measure rest is the one converted.',
      'A <fermata> on a rest written over a rest that already fills the measure is not ' +
        'converted.',
    ])
  })

  test('reports each thing the rest carries', () => {
    const { sequences, lost: reported } = lost(
      measureRest +
        wholeRest(
          '<stem>up</stem><notations><fermata/><articulations><accent/></articulations>' +
            '</notations><lyric><text>la</text></lyric>',
        ),
    )

    expect(sequences).toEqual([{ voice: '1', fullMeasure: {}, content: [] }])
    expect(reported).toEqual([
      ['redundant:rest', 'rest'],
      ['redundant:rest', 'stem'],
      ['redundant:rest', 'fermata'],
      ['redundant:rest', 'accent'],
      ['redundant:rest', 'lyric'],
    ])
  })

  test('reads and does not report what the source does not draw', () => {
    const { lost: reported } = lost(
      measureRest +
        wholeRest(
          '<stem>up</stem><notations print-object="no"><articulations><accent/></articulations>' +
            '</notations>',
          true,
        ),
    )

    expect(reported).toEqual([['redundant:rest', 'rest']])
  })

  test('reports a slur started on the rest once, where it starts', () => {
    const note =
      '<note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration>' +
      '<voice>2</voice><type>whole</type><notations><slur type="stop"/></notations></note>'
    const { lost: reported } = lost(
      measureRest +
        wholeRest('<notations><slur type="start"/></notations>') +
        '<backup><duration>16</duration></backup>' +
        note,
    )

    expect(reported).toEqual([
      ['redundant:rest', 'rest'],
      ['redundant:rest', 'slur'],
    ])
  })

  test('reports a slur stopped on the rest once, where it stops', () => {
    const note =
      '<note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration>' +
      '<voice>2</voice><type>whole</type><notations><slur type="start"/></notations></note>'
    const { lost: reported } = lost(
      note +
        '<backup><duration>16</duration></backup>' +
        measureRest +
        wholeRest('<notations><slur type="stop"/></notations>'),
    )

    expect(reported).toEqual([
      ['redundant:rest', 'rest'],
      ['redundant:rest', 'slur'],
    ])
  })

  // A grace note takes none of the measure's time, so a grace rest is not
  // silence over the measure rest. The measure rest stays an event for the
  // grace notes to stand beside.
  test('keeps a grace rest written over the measure rest', () => {
    const { sequences, lost: reported } = lost(
      measureRest + '<note><grace/><rest/><voice>1</voice><type>eighth</type></note>',
    )

    expect(sequences?.[0]?.content.map((item) => ('type' in item ? item.type : 'event'))).toEqual([
      'event',
      'grace',
    ])
    expect(reported).toEqual([])
  })

  test('says nothing of a beam on the rest, which beams nothing', () => {
    expect(lost(measureRest + wholeRest('<beam number="1">begin</beam>')).lost).toEqual([
      ['redundant:rest', 'rest'],
    ])
  })

  // Read before the rest's own ratio opens, its length has no note value, as a
  // rest filling an irregular measure has none. It is still a rest over the
  // measure rest.
  test.each([
    ['3', '2', '2'],
    ['5', '4', '5'],
  ])(
    'drops a rest with no value in a %s:%s ratio lasting %s divisions',
    (actual, normal, units) => {
      const { mnx, warnings } = convertValid(
        '<score-partwise><part id="P1"><measure number="1">' +
          '<attributes><divisions>3</divisions><time><beats>4</beats><beat-type>4</beat-type>' +
          '</time></attributes>' +
          '<note><rest measure="yes"/><duration>12</duration><voice>1</voice></note>' +
          '<backup><duration>12</duration></backup>' +
          `<note><rest/><duration>${units}</duration><voice>1</voice><time-modification>` +
          `<actual-notes>${actual}</actual-notes><normal-notes>${normal}</normal-notes>` +
          '<normal-type>quarter</normal-type></time-modification></note>' +
          '</measure></part></score-partwise>',
      )

      expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
        { voice: '1', fullMeasure: {}, content: [] },
      ])
      expect(warnings.map((w) => [w.code, w.element])).toEqual([['redundant:rest', 'rest']])
    },
  )

  test('refuses a rest stating neither a value nor a duration', () => {
    expect(() =>
      convertMusicXML(inMeasure(measureRest + '<note><rest/><voice>1</voice></note>')),
    ).toThrow('A <note> states neither a <type> nor a <duration>.')
  })

  // The voice rests the measure, so the rest's own ratio is all that scales
  // it, and the cursor moves on by the length the ratio gives it.
  test('moves the cursor past a rest with no duration by its ratio', () => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>12</divisions><time><beats>4</beats><beat-type>4</beat-type>' +
        '</time></attributes>' +
        '<note><rest measure="yes"/><duration>48</duration><voice>1</voice></note>' +
        '<backup><duration>48</duration></backup>' +
        '<note><rest/><voice>1</voice><type>eighth</type><time-modification>' +
        '<actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification></note>' +
        '<backup><duration>4</duration></backup>' +
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>48</duration>' +
        '<voice>2</voice><type>whole</type></note>' +
        '</measure></part></score-partwise>',
    )

    const voice2 = mnx.parts[0]?.measures[0]?.sequences[1]?.content
    expect(voice2?.map((item) => ('type' in item ? item.type : 'event'))).toEqual(['event'])
    expect(warnings.map((w) => [w.code, w.element])).toEqual([['redundant:rest', 'rest']])
  })
})

// A <backup> reaching back further than the measure has run is reported where
// the music after it is written, which for a rest filling the measure is the
// rest itself.
describe('a measure rest written after a backup past the measure start', () => {
  test('reports the reach and writes the rest at the measure start', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<backup><duration>8</duration></backup>' +
          '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>',
      ),
    )

    expect(warnings.map((warning) => warning.code)).toEqual(['inconsistent:backup'])
    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({})
  })
})

// A grace note takes none of the measure's time, so a voice leading into a
// measure of silence with one still rests through it. MNX wants the sequence
// stating a full-measure rest to hold nothing, so the rest is written as the
// event its length has a value for and the grace notes stand beside it. Which
// side of the rest the grace notes are written on says nothing about the
// music, so both orders convert to the same thing.
describe('a rest filling a measure a grace note leads into', () => {
  const grace =
    '<note><grace/><pitch><step>D</step><octave>5</octave></pitch>' +
    '<type>quarter</type><voice>1</voice></note>'
  const measureRest = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>'

  test('writes the rest as an event beside the grace notes', () => {
    const { mnx, warnings } = convertValid(inMeasure(grace + measureRest))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.content.map((item) => ('type' in item ? item.type : 'event'))).toEqual([
      'grace',
      'event',
    ])
    expect(sequence?.fullMeasure).toBeUndefined()
    expect(warnings).toEqual([])
  })

  test('states the rest with the value its length is written as', () => {
    const { mnx } = convertValid(inMeasure(grace + measureRest))
    const event = mnx.parts[0]?.measures[0]?.sequences[0]?.content[1]

    expect(event && !('type' in event) && event.duration).toEqual({ base: 'quarter' })
    expect(event && !('type' in event) && event.rest).toEqual({})
  })

  // Nothing is different where the voice holds no grace note: the rest is
  // still the sequence's own.
  test('leaves a rest with no grace note before it on the sequence', () => {
    const { mnx } = convertValid(inMeasure(measureRest))

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({})
  })

  // A grace note over a resting bar is as often written after the rest as
  // before it, and leads into the next measure's downbeat either way, so the
  // rest is written as the same event in both orders.
  test('writes the rest as an event where the grace notes follow it', () => {
    const { mnx, warnings } = convertValid(inMeasure(measureRest + grace))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.content.map((item) => ('type' in item ? item.type : 'event'))).toEqual([
      'event',
      'grace',
    ])
    expect(sequence?.fullMeasure).toBeUndefined()
    expect(warnings).toEqual([])
  })

  test('states the rest that follows the grace notes with its own value', () => {
    const { mnx } = convertValid(inMeasure(measureRest + grace))
    const event = mnx.parts[0]?.measures[0]?.sequences[0]?.content[0]

    expect(event && !('type' in event) && event.duration).toEqual({ base: 'quarter' })
    expect(event && !('type' in event) && event.rest).toEqual({})
  })

  // A <backup> written over the rest takes the voice to the measure start,
  // and what follows there is a second line of the voice rather than music
  // written after the rest. A grace note there leads into that line's note.
  test('leaves the rest alone where the grace note leads into another line', () => {
    const { mnx } = convertValid(
      inMeasure(
        measureRest +
          '<backup><duration>4</duration></backup>' +
          grace +
          '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
          '<type>quarter</type><voice>1</voice></note>',
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences.map((sequence) => [
        sequence.content.map((item) => ('type' in item ? item.type : 'event')),
        sequence.fullMeasure !== undefined,
      ]),
    ).toEqual([
      [[], true],
      [['grace', 'event'], false],
    ])
  })

  // A voice that rests one line of the measure can sound another. The rest
  // is the first line's, so a grace note in the line the voice is sounding
  // stands there and leaves the rest where it is.
  test('leaves a measure rest in another line of the voice alone', () => {
    const { mnx } = convertValid(
      inMeasure(
        measureRest +
          '<backup><duration>4</duration></backup>' +
          '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
          '<type>quarter</type><voice>1</voice></note>' +
          grace,
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences.map((sequence) => [
        sequence.content.map((item) => ('type' in item ? item.type : 'event')),
        sequence.fullMeasure !== undefined,
      ]),
    ).toEqual([
      [[], true],
      [['event', 'grace'], false],
    ])
  })

  // A bracket the grace note itself opens starts at the grace note, so the rest
  // written before it stands outside it. The same two written the other way
  // round are refused, because there the bracket reaches the rest.
  test('leaves the rest outside a bracket the grace note opens', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        measureRest +
          '<note><grace/><pitch><step>D</step><octave>5</octave></pitch><type>eighth</type>' +
          '<voice>1</voice><time-modification><actual-notes>3</actual-notes>' +
          '<normal-notes>2</normal-notes></time-modification>' +
          '<notations><tuplet type="start" number="1"/></notations></note>',
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences[0]?.content.map((item) =>
        'type' in item ? item.type : 'event',
      ),
    ).toEqual(['event', 'grace'])
    expect(warnings.map((warning) => warning.code)).toEqual([
      'unrepresentable:tuplet-span',
      'unrepresentable:tuplet-untimed',
    ])
  })

  // The rest counts once toward the staff the voice sits on, whichever side
  // of it the grace notes stand, so two grace notes on the other staff
  // outweigh it in both orders.
  test.each([
    ['before', 1],
    ['after', 0],
  ])('places the voice by the grace notes %s the rest', (order, at) => {
    const staves =
      '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef>' +
      '<clef number="2"><sign>F</sign><line>4</line></clef>'
    const onStaff2 = grace.replace('</voice>', '</voice><staff>2</staff>')
    const rest = measureRest.replace('</voice>', '</voice><staff>1</staff>')
    const graces = onStaff2 + onStaff2
    const { mnx } = convertValid(
      inMeasure(order === 'before' ? graces + rest : rest + graces, staves),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]
    const event = sequence?.content[at]

    expect(sequence?.staff).toBe(2)
    expect(event && !('type' in event) && event.staff).toBe(1)
  })

  // The grace note leads into a rest the voice drops as silence over its
  // measure rest, so it stays in the line that rests the measure, and the
  // rest there is written as an event.
  test('writes the rest as an event where a grace note is carried back beside it', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        measureRest +
          '<backup><duration>4</duration></backup>' +
          '<note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration>' +
          '<type>half</type><voice>1</voice></note>' +
          '<backup><duration>4</duration></backup>' +
          grace +
          '<note><rest/><duration>2</duration><voice>1</voice><type>eighth</type></note>',
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences.map((sequence) => [
        sequence.content.map((item) => ('type' in item ? item.type : 'event')),
        sequence.fullMeasure,
      ]),
    ).toEqual([
      [['event', 'grace'], undefined],
      [['event'], undefined],
    ])
    expect(warnings.map((warning) => warning.code)).toEqual([
      'inconsistent:voice',
      'redundant:rest',
    ])
  })

  // The rest takes its form before the bracket after it settles. Standing as
  // a space of its length until then, it would be silence the bracket takes
  // in as its own.
  test('keeps the rest out of the silence before a bracket the grace note opens', () => {
    const tupletGrace = (type: string) =>
      '<note><grace/><pitch><step>D</step><octave>5</octave></pitch><type>eighth</type>' +
      '<voice>1</voice><time-modification><actual-notes>3</actual-notes>' +
      `<normal-notes>2</normal-notes></time-modification><notations><tuplet type="${type}"/>` +
      '</notations></note>'
    const { mnx } = convertValid(
      '<score-partwise><part id="P1"><measure number="1"><attributes><divisions>12</divisions>' +
        '<time><beats>2</beats><beat-type>4</beat-type></time>' +
        `${TREBLE}</attributes>` +
        '<note><rest measure="yes"/><duration>6</duration><voice>1</voice></note>' +
        tupletGrace('start') +
        '<forward><duration>4</duration></forward>' +
        tupletGrace('stop') +
        '</measure></part></score-partwise>',
    )

    const content = mnx.parts[0]?.measures[0]?.sequences[0]?.content
    expect(content?.[0]).toEqual({ duration: { base: 'eighth' }, rest: {} })
    const tuplet = content?.[1]
    expect(tuplet && 'type' in tuplet && tuplet.type === 'tuplet' && tuplet.content).toEqual([
      expect.objectContaining({ type: 'grace' }),
      { type: 'space', duration: [1, 8] },
      expect.objectContaining({ type: 'grace' }),
      { type: 'space', duration: [1, 4] },
    ])
    expect(content).toHaveLength(2)
  })

  // A <forward> before the rest is silence the voice passed over, and MNX
  // states it as a space. The rest is written where it stands, so the space
  // before it stands too.
  test('keeps the silence the source passed over before the rest', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<forward><duration>2</duration></forward>' +
          '<note><rest measure="yes"/><duration>2</duration><voice>1</voice></note>' +
          grace,
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.content).toEqual([
      { type: 'space', duration: [1, 8] },
      { duration: { base: 'eighth' }, rest: {} },
      expect.objectContaining({ type: 'grace' }),
    ])
    expect(warnings).toEqual([])
  })

  // Which side of the rest the grace notes are written on says nothing about
  // the rest, so what the rest carries converts the same either way.
  const stemmedRest =
    '<note><rest measure="yes"/><duration>4</duration><voice>1</voice><stem>up</stem></note>'
  const markedRest =
    '<note><rest measure="yes"/><duration>4</duration><voice>1</voice>' +
    '<notations><articulations><staccato/></articulations></notations></note>'

  test.each([
    ['stem', 'before', grace + stemmedRest, 1, [{}, 'up']],
    ['stem', 'after', stemmedRest + grace, 0, [{}, 'up']],
    ['marking', 'before', grace + markedRest, 1, [{ staccato: {} }, undefined]],
    ['marking', 'after', markedRest + grace, 0, [{ staccato: {} }, undefined]],
  ])('keeps the %s of the rest with the grace notes %s it', (_, __, body, at, expected) => {
    const { mnx, warnings } = convertValid(inMeasure(body))
    const event = mnx.parts[0]?.measures[0]?.sequences[0]?.content[at]

    expect(event && !('type' in event) && [event.markings ?? {}, event.stemDirection]).toEqual(
      expected,
    )
    expect(warnings).toEqual([])
  })

  test('reads a stem of none on the rest the grace notes follow as losing nothing', () => {
    const { warnings } = convertValid(
      inMeasure(stemmedRest.replace('<stem>up</stem>', '<stem>none</stem>') + grace),
    )

    expect(warnings).toEqual([])
  })

  // The grace notes take none of the measure's time, so after a <forward>
  // past them the voice has still sounded nothing. The grace notes keep the
  // rest off the sequence, so the silence before it stays a space. A stem
  // keeps the rest an event from the start, and without one it is restored
  // as an event once the measure is whole: both read the same.
  test.each([
    ['without a stem', '', undefined],
    ['with a stem', '<stem>up</stem>', 'up'],
  ])('keeps the silence a forward passed over after the grace notes, %s', (_, stem, up) => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        grace +
          '<forward><duration>2</duration></forward>' +
          `<note><rest measure="yes"/><duration>4</duration><voice>1</voice>${stem}</note>`,
      ),
    )
    const content = mnx.parts[0]?.measures[0]?.sequences[0]?.content

    expect(content?.slice(1)).toEqual([
      { type: 'space', duration: [1, 8] },
      { duration: { base: 'quarter' }, rest: {}, stemDirection: up },
    ])
    expect(content?.[0]).toMatchObject({ type: 'grace' })
    expect(warnings).toEqual([])
  })

  // An irregular measure has no note value to write the rest as, so there is
  // nothing to make an event of. The rest is written as a space of its
  // length beside the grace notes, on whichever side they are written.
  const irregular = (
    body: string,
    time = '<time><beats>5</beats><beat-type>4</beat-type></time>',
  ) =>
    '<score-partwise><part id="P1"><measure number="1">' +
    `<attributes><divisions>4</divisions>${time}</attributes>` +
    body +
    '</measure></part></score-partwise>'
  const irregularRest = '<note><rest measure="yes"/><duration>20</duration><voice>1</voice></note>'
  const kinds = (body: string, time?: string) => {
    const { mnx, warnings } = convertValid(irregular(body, time))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]
    return {
      fullMeasure: sequence?.fullMeasure,
      content: sequence?.content.map((item) =>
        'type' in item && item.type === 'space'
          ? ['space', item.duration]
          : ['type' in item ? item.type : 'event'],
      ),
      warnings: warnings.map((w) => [w.code, w.element, w.context.measure]),
    }
  }
  const space = ['space', [5, 4]]
  const reported = [['unrepresentable:grace-beside-rest', 'rest', 1]]

  test.each([
    ['marked', irregularRest, undefined],
    ['marked with no duration', '<note><rest measure="yes"/><voice>1</voice></note>', undefined],
    [
      'drawn to the measure',
      '<note><rest/><duration>20</duration><voice>1</voice></note>',
      undefined,
    ],
    [
      'in a measure with no time signature',
      '<note><rest/><duration>20</duration><voice>1</voice></note>',
      '',
    ],
  ])('writes a rest %s as a space beside the grace notes, in both orders', (_, rest, time) => {
    expect(kinds(grace + rest, time)).toEqual({
      fullMeasure: undefined,
      content: [['grace'], space],
      warnings: reported,
    })
    expect(kinds(rest + grace, time)).toEqual({
      fullMeasure: undefined,
      content: [space, ['grace']],
      warnings: reported,
    })
  })

  test('reports the space where the rest stands, before what is written after it', () => {
    const direction =
      '<direction><direction-type><other-direction>ad lib.</other-direction>' +
      '</direction-type></direction>'

    expect(kinds(irregularRest + direction + grace).warnings).toEqual([
      ...reported,
      ['unrepresentable:element', 'other-direction', 1],
    ])
  })

  // The space states the length the rest on the sequence could not, so only
  // the rest that stays on the sequence reports it lost.
  test('reports the length of a rest with no time signature only where it stays on the sequence', () => {
    const bare = '<note><rest/><duration>20</duration><voice>1</voice></note>'

    expect(kinds(bare, '').warnings).toEqual([['unrepresentable:rest-length', 'rest', 1]])
    expect(kinds(bare + grace, '').warnings).toEqual(reported)
    expect(convertValid(irregular(bare, '')).warnings[0]?.message).toContain(
      'a measure written with no time signature',
    )
  })

  // A time signature stated after the rest is the next measure's, so the rest
  // is still in a measure with the time signature it opened with.
  test.each([
    ['with no time signature', '', '<time><beats>3</beats><beat-type>4</beat-type></time>'],
    [
      'with a time signature',
      '<time><beats>5</beats><beat-type>4</beat-type></time>',
      '<time><senza-misura/></time>',
    ],
  ])('words the rest length in a measure that opens %s', (_, opens, late) => {
    const bare = '<note><rest/><duration>18</duration><voice>1</voice></note>'
    const message = (time: string) =>
      convertValid(irregular(bare + `<attributes>${late}</attributes>`, time)).warnings.find(
        (warning) => warning.code === 'unrepresentable:rest-length',
      )?.message

    expect(message(opens)).toContain(
      opens === '' ? 'a measure written with no time signature' : 'no note value can write',
    )
  })

  // The space names no staff, so the rest still counts toward the staff the
  // voice sits on. With one grace note on each staff the two tie, and a tie
  // goes to the staff written first.
  test.each([
    ['before', 0, 1, undefined],
    ['after', 1, 2, 1],
  ])('places the voice by the rest and grace notes %s it', (order, at, staff, graceStaff) => {
    const rest =
      '<note><rest measure="yes"/><duration>20</duration><voice>1</voice><staff>2</staff></note>'
    const onStaff1 = grace.replace('</voice>', '</voice><staff>1</staff>')
    const { mnx, warnings } = convertValid(
      irregular(
        order === 'before' ? onStaff1 + rest : rest + onStaff1,
        '<staves>2</staves><time><beats>5</beats><beat-type>4</beat-type></time>',
      ),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]
    const group = sequence?.content[at]

    expect(sequence?.staff).toBe(staff)
    expect(group && 'type' in group && group.type === 'grace' && group.content[0]?.staff).toBe(
      graceStaff,
    )
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual(reported)
  })

  // The warning is about the rest, so it names the rest's line whichever
  // side the grace notes are written on.
  test.each([
    ['before', grace + '\n' + irregularRest, 2],
    ['after', irregularRest + '\n' + grace, 1],
  ])('reports the line of the rest, with grace notes %s it', (_, body, line) => {
    expect(convertValid(irregular(body)).warnings.map((w) => w.context.line)).toEqual([line])
  })

  // A rest that does not open the measure stands after the silence before it,
  // and the space written for it does too.
  test('keeps the silence before a rest that does not open the measure', () => {
    const late = '<note><rest measure="yes"/><duration>18</duration><voice>1</voice></note>'

    expect(kinds('<forward><duration>2</duration></forward>' + late + grace).content).toEqual([
      ['space', [1, 8]],
      ['space', [9, 8]],
      ['grace'],
    ])
  })

  // The space is as long as the source makes the rest, as a rest standing as
  // an event would be, even where that leaves the voice short of the measure.
  test('writes a rest shorter than the measure as a space of its own length', () => {
    expect(kinds(grace + '<note><rest/><duration>5</duration><voice>1</voice></note>')).toEqual({
      fullMeasure: undefined,
      content: [['grace'], ['space', [5, 16]]],
      warnings: reported,
    })
  })

  // A grace note after a <backup> over the rest leads into another line, so
  // the rest stays on the sequence. Marked as the measure's, it loses no
  // length there.
  test('leaves a rest no note value writes on the sequence beside another line', () => {
    const { mnx, warnings } = convertValid(
      irregular(
        irregularRest +
          '<backup><duration>20</duration></backup>' +
          grace +
          '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
          '<type>quarter</type><voice>1</voice></note>',
      ),
    )

    expect(
      mnx.parts[0]?.measures[0]?.sequences.map((sequence) => [
        sequence.content.map((item) => ('type' in item ? item.type : 'event')),
        sequence.fullMeasure,
      ]),
    ).toEqual([
      [[], {}],
      [['grace', 'event'], undefined],
    ])
    expect(warnings.map((warning) => warning.code)).toEqual(['inconsistent:voice'])
  })

  test('keeps the silence a forward passed over before the grace notes', () => {
    const { mnx, warnings } = convertValid(
      inMeasure('<forward><duration>2</duration></forward>' + grace + measureRest),
    )
    const content = mnx.parts[0]?.measures[0]?.sequences[0]?.content

    expect(content?.map((item) => ('type' in item ? item.type : 'event'))).toEqual([
      'space',
      'grace',
      'event',
    ])
    expect(content?.[0]).toEqual({ type: 'space', duration: [1, 8] })
    expect(warnings).toEqual([])
  })

  const refusal = (body: string, time?: string) => {
    try {
      convertMusicXML(irregular(body, time))
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return ''
  }

  // Nothing says how long the rest lasts: no <duration>, no time signature
  // and no written value.
  const noLength = '<note><rest measure="yes"/><voice>1</voice></note>'
  test.each([
    ['before', grace + noLength],
    ['after', noLength + grace],
  ])('refuses a rest with grace notes %s it and no length to write a space of', (_, body) => {
    expect(refusal(body, '')).toContain(
      'neither a note value nor a length says how long that rest lasts',
    )
  })

  // The refusal is about the rest, so it names the rest's line whichever
  // side the grace notes are written on.
  test.each([
    ['before', grace + '\n' + noLength, 2],
    ['after', noLength + '\n' + grace, 1],
  ])('names the line of the rest with no length, with grace notes %s it', (_, body, line) => {
    let thrown: unknown
    try {
      convertMusicXML(irregular(body, ''))
    } catch (error) {
      thrown = error
    }

    expect(thrown).toMatchObject({ line })
  })

  const graceMember =
    '<note><grace/><chord/><pitch><step>F</step><octave>5</octave></pitch>' +
    '<type>quarter</type><voice>1</voice></note>'

  test('joins a grace chord member to the grace note after the rest', () => {
    const { mnx, warnings } = convertValid(irregular(irregularRest + grace + graceMember))
    const group = mnx.parts[0]?.measures[0]?.sequences[0]?.content[1]

    expect(
      group && 'type' in group && group.type === 'grace' && group.content[0]?.notes,
    ).toHaveLength(2)
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual(reported)
  })

  // The rest stands between the chord member and the grace note before it,
  // and a rest is not a note to join.
  test.each([
    ['a grace note', graceMember],
    [
      'a full note',
      '<note><chord/><pitch><step>F</step><octave>5</octave></pitch><duration>20</duration>' +
        '<voice>1</voice></note>',
    ],
  ])('refuses %s marked as a chord straight after the rest', (_, member) => {
    expect(refusal(grace + irregularRest + member)).toContain('rest cannot be part of a chord')
  })

  // A note written over the rest in the same voice opens a line of its own,
  // and a grace chord there joins its own grace note.
  test('joins a grace chord member to a grace note in another line of the voice', () => {
    const quarter = (step: string) =>
      `<note><pitch><step>${step}</step><octave>5</octave></pitch><duration>4</duration>` +
      '<type>quarter</type><voice>1</voice></note>'
    const { mnx, warnings } = convertValid(
      irregular(
        irregularRest +
          grace +
          '<backup><duration>20</duration></backup>' +
          quarter('C') +
          grace.replace('D', 'G') +
          graceMember +
          quarter('D'),
      ),
    )
    const content = mnx.parts[0]?.measures[0]?.sequences[1]?.content
    const group = content?.find((item) => 'type' in item && item.type === 'grace')

    expect(
      group && 'type' in group && group.type === 'grace' && group.content[0]?.notes,
    ).toHaveLength(2)
    expect(warnings.map((w) => w.code)).toEqual([
      'unrepresentable:grace-beside-rest',
      'inconsistent:voice',
    ])
  })

  test('keeps a slur starting on the grace note after the rest', () => {
    const { mnx, warnings } = convertValid(
      irregular(
        irregularRest +
          '<note><grace/><pitch><step>D</step><octave>5</octave></pitch><type>quarter</type>' +
          '<voice>1</voice><notations><slur type="start" number="1"/></notations></note>',
      ).replace(
        '</measure></part>',
        '</measure><measure number="2"><note><pitch><step>C</step><octave>5</octave></pitch>' +
          '<duration>4</duration><type>quarter</type><voice>1</voice>' +
          '<notations><slur type="stop" number="1"/></notations></note>' +
          '<forward><duration>16</duration></forward></measure></part>',
      ),
    )
    const group = mnx.parts[0]?.measures[0]?.sequences[0]?.content[1]

    expect(
      group && 'type' in group && group.type === 'grace' && group.content[0]?.slurs,
    ).toHaveLength(1)
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual(reported)
  })

  // The rest is gone, so what was drawn on it goes with it, and the warning
  // above reports that.
  const withFermata =
    '<note><rest measure="yes"/><duration>20</duration><voice>1</voice>' +
    '<notations><fermata/></notations></note>'
  test.each([
    ['before', grace + withFermata],
    ['after', withFermata + grace],
  ])('reports a fermata on the rest once, as the rest, with grace notes %s it', (_, body) => {
    const { warnings } = convertValid(irregular(body))

    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual(reported)
    expect(warnings[0]?.message).toContain('nor a fermata, a position or parentheses stated on it')
  })

  // Neither MNX's rest on the sequence nor a space carries what only an event
  // holds, and no note value writes the rest as an event.
  test.each([
    ['a stem', '<stem>up</stem>', 'stem'],
    [
      'a mark',
      '<notations><articulations><staccato placement="above"/></articulations></notations>',
      'staccato',
    ],
    ['a slur', '<notations><slur type="start" number="1" placement="above"/></notations>', 'slur'],
    ['the end of a slur', '<notations><slur type="stop" number="1"/></notations>', 'slur'],
    ['a lyric', '<lyric number="1"><syllabic>single</syllabic><text>la</text></lyric>', 'lyric'],
  ])('reports %s on the rest as having no home', (_, inner, element) => {
    const rest = irregularRest.replace('</note>', `${inner}</note>`)
    const carried = ['unrepresentable:element', element, 1]

    expect(kinds(rest).warnings).toEqual([carried])
    expect(kinds(grace + rest).warnings).toEqual([...reported, carried])
    expect(kinds(rest + grace).warnings).toEqual([...reported, carried])
  })

  test('says why what the rest carries has no home', () => {
    const { warnings } = convertValid(
      irregular(irregularRest.replace('</note>', '<stem>up</stem></note>')),
    )

    expect(warnings[0]?.message).toBe(
      'A <stem> on a rest that fills the measure is not converted. No note value writes the ' +
        'rest as an event, and neither the rest MNX states on the sequence nor a space ' +
        'written for it carries one.',
    )
  })

  test('reports a mark MNX cannot state once', () => {
    const rest = irregularRest.replace(
      '</note>',
      '<notations><ornaments><tremolo type="single">0</tremolo></ornaments></notations></note>',
    )

    expect(kinds(rest).warnings).toEqual([['unrepresentable:element', 'tremolo', 1]])
  })

  test('reports a detached legato on it once', () => {
    const rest = irregularRest.replace(
      '</note>',
      '<notations><articulations><detached-legato/></articulations></notations></note>',
    )

    expect(kinds(rest).warnings).toEqual([['unrepresentable:element', 'detached-legato', 1]])
  })

  // A slur passing over the rest needs nothing of it.
  test('reports only what the rest carries beside what it cannot', () => {
    const rest = irregularRest.replace(
      '</note>',
      '<notations><articulations><staccato/><doit/></articulations>' +
        '<slur type="continue" number="1"/></notations></note>',
    )

    expect(kinds(rest).warnings).toEqual([
      ['unrepresentable:element', 'staccato', 1],
      ['unrepresentable:element', 'doit', 1],
      ['unsupported:element', 'slur', 1],
    ])
  })

  test('leaves what the rest does not carry to be reported as any note’s is', () => {
    const rest = irregularRest.replace('<rest measure="yes"/>', '<rest measure="yes" wibble="1"/>')

    expect(kinds(rest.replace('</note>', '<stem>up</stem></note>')).warnings).toEqual([
      ['unsupported:attribute', 'rest', 1],
      ['unrepresentable:element', 'stem', 1],
    ])
  })

  test('reports what the rest carries in the order the source writes it', () => {
    const rest = irregularRest.replace(
      '</note>',
      '<notations><slur type="start" number="1"/></notations>' +
        '<notations><articulations><staccato/><accent/></articulations>' +
        '<technical><down-bow/></technical></notations>' +
        '<notations><articulations><tenuto/></articulations></notations></note>',
    )

    expect(kinds(rest).warnings.map(([, element]) => element)).toEqual([
      'slur',
      'staccato',
      'accent',
      'down-bow',
      'tenuto',
    ])
  })

  // The slur end is lost with the rest, but it still ends or begins its slur,
  // so no other end in the part pairs with one it closed or opened.
  describe('a slur end on the rest', () => {
    const slurNote = (type: string) =>
      '<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration>' +
      '<type>quarter</type><voice>1</voice>' +
      `<notations><slur type="${type}" number="1"/></notations></note>` +
      '<forward><duration>16</duration></forward>'
    const slurRest = (...types: string[]) =>
      irregularRest.replace(
        '</note>',
        `<notations>${types.map((type) => `<slur type="${type}" number="1"/>`).join('')}` +
          '</notations></note>',
      )
    const measures = (...bodies: string[]) =>
      irregular(bodies[0] ?? '').replace(
        '</measure></part>',
        bodies
          .slice(1)
          .map((body, index) => `</measure><measure number="${String(index + 2)}">${body}`)
          .join('') + '</measure></part>',
      )
    const convert = (...bodies: string[]) => {
      const { mnx, warnings } = convertValid(measures(...bodies))
      return {
        slurs: mnx.parts[0]?.measures.flatMap((measure) =>
          measure.sequences.flatMap((sequence) =>
            sequence.content.flatMap((item) => ('slurs' in item ? (item.slurs ?? []) : [])),
          ),
        ),
        warnings: warnings.map((w) => [w.code, w.element, w.context.measure]),
      }
    }

    test('closes a slur and opens the next, writing neither', () => {
      expect(convert(slurNote('start'), slurRest('stop', 'start'), slurNote('stop'))).toEqual({
        slurs: [],
        warnings: [
          ['unrepresentable:element', 'slur', 2],
          ['unrepresentable:element', 'slur', 2],
        ],
      })
    })

    test('closes a slur and opens the next where the rest writes the start first', () => {
      expect(convert(slurNote('start'), slurRest('start', 'stop'), slurNote('stop'))).toEqual({
        slurs: [],
        warnings: [
          ['unrepresentable:element', 'slur', 2],
          ['unrepresentable:element', 'slur', 2],
        ],
      })
    })

    test('closes the slur a note before it opens', () => {
      expect(convert(slurNote('start'), slurRest('stop'))).toEqual({
        slurs: [],
        warnings: [['unrepresentable:element', 'slur', 2]],
      })
    })

    test('opens the slur a note after it closes', () => {
      expect(convert(slurRest('start'), slurNote('stop'))).toEqual({
        slurs: [],
        warnings: [['unrepresentable:element', 'slur', 1]],
      })
    })

    test('leaves a later stop with no start as an orphan', () => {
      expect(convert(slurNote('start'), slurRest('stop'), slurNote('stop'))).toEqual({
        slurs: [],
        warnings: [
          ['unrepresentable:element', 'slur', 2],
          ['unclosed:spanner', 'slur', 3],
        ],
      })
    })
  })

  // A hidden rest is time with nothing drawn in it, which is what a space is.
  const hidden = (inner = '') =>
    '<note print-object="no"><rest measure="yes"/><duration>20</duration><voice>1</voice>' +
    `${inner}</note>`
  const hiddenReported = [['unrepresentable:attribute', 'note', 1]]

  test.each([
    ['before', grace + hidden()],
    ['after', hidden() + grace],
  ])('writes a hidden rest as a space with nothing lost, with grace notes %s it', (_, body) => {
    expect(kinds(body).warnings).toEqual([])
  })

  test('reports a fermata over a hidden rest written as a space', () => {
    expect(kinds(hidden('<notations><fermata/></notations>') + grace).warnings).toEqual(reported)
  })

  // A rest is drawn with no stem, and a hidden one with nothing at all, so
  // neither loses a stem it states.
  test.each([
    [
      'a stem of none',
      irregularRest.replace('</note>', '<stem default-y="-20"> none </stem></note>'),
      [],
      reported,
    ],
    ['a hidden stem', hidden('<stem default-y="10">up</stem>'), [], []],
  ])('reads %s on the rest as losing nothing', (_, rest, onSequence, asSpace) => {
    expect(kinds(rest).warnings).toEqual(onSequence)
    expect(kinds(rest + grace).warnings).toEqual(asSpace)
  })

  // Only the rest is hidden. Its <notations> block is shown, so the marks in
  // it are drawn.
  test('reports a mark in a shown block on a hidden rest', () => {
    const rest = hidden('<notations><articulations><accent/></articulations></notations>')

    expect(kinds(rest + grace).warnings).toEqual([['unrepresentable:element', 'accent', 1]])
  })

  // A mark in a hidden block is not drawn, so losing it loses nothing drawn,
  // and saying the block is drawn anyway would be wrong.
  const hiddenBlock = (inner: string) =>
    irregularRest.replace('</note>', `<notations print-object="no">${inner}</notations></note>`)
  const blockDrawn = ['unrepresentable:attribute', 'notations', 1]

  test('reads a mark in a hidden block on the rest as losing nothing', () => {
    const rest = hiddenBlock('<articulations><accent placement="above"/></articulations>')

    expect(kinds(rest).warnings).toEqual([])
    expect(kinds(rest + grace).warnings).toEqual(reported)
  })

  // A fermata is converted over the rest on the sequence, so the block hiding
  // it is drawn anyway. As a space, the rest carries no fermata at all.
  test('reports a hidden block as drawn only where it holds a fermata the rest keeps', () => {
    const rest = hiddenBlock('<articulations><accent/></articulations><fermata/>')
    const { warnings } = convertValid(irregular(rest))

    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual([blockDrawn])
    expect(warnings[0]?.message).toContain('The block holds <fermata>.')
    expect(kinds(rest + grace).warnings).toEqual(reported)
  })

  test('says nothing about a hidden block holding only a fermata the rest drops', () => {
    const rest = irregularRest.replace(
      '</note>',
      '<notations><fermata/></notations><notations print-object="no"><fermata/></notations></note>',
    )

    expect(kinds(rest).warnings).toEqual([['unrepresentable:fermata', 'fermata', 1]])
  })

  test('reports a hidden rest and a hidden block holding its fermata as drawn', () => {
    const rest = hidden(
      '<notations print-object="no"><articulations><accent/></articulations><fermata/>' +
        '</notations>',
    )

    expect(kinds(rest).warnings).toEqual([...hiddenReported, blockDrawn])
    expect(kinds(rest + grace).warnings).toEqual(reported)
  })

  // The slur end still closes or opens its slur, so its loss reaches the
  // other end, which is drawn.
  test('reports a slur end in a hidden block on the rest', () => {
    const rest = hiddenBlock('<slur type="start" number="1"/>')

    expect(kinds(rest).warnings).toEqual([['unrepresentable:element', 'slur', 1]])
  })

  test('reports a hidden block on a rest a note value writes as drawn', () => {
    const rest = hiddenBlock('<articulations><accent/></articulations>').replace('20', '16')

    expect(kinds(rest, '<time><beats>4</beats><beat-type>4</beat-type></time>')).toMatchObject({
      content: [['event']],
      warnings: [blockDrawn],
    })
  })
})

// A grace note takes none of the measure's time, so a grace rest is never the
// measure's rest, whatever it is marked as.
describe('a grace rest marked as the measure rest or lasting as long', () => {
  const note =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
    '<voice>1</voice><type>quarter</type></note>'

  const lostMark = ['unsupported:attribute', 'measure']
  test.each([
    ['a stem', '<stem>up</stem>', [['missing:note-type', undefined], lostMark]],
    ['a written value', '<type>eighth</type>', [lostMark]],
  ])('converts a grace rest with %s as a grace rest, reporting the mark', (_, body, lost) => {
    const { mnx, warnings } = convertValid(
      inMeasure(`<note><grace/><rest measure="yes"/><voice>1</voice>${body}</note>${note}`),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.content.map((item) => ('type' in item ? item.type : 'event'))).toEqual([
      'grace',
      'event',
    ])
    expect(sequence?.fullMeasure).toBeUndefined()
    expect(warnings.map((w) => [w.code, w.attribute])).toEqual(lost)
  })

  // A grace note states no <duration>. One that does states nothing the
  // measure takes from it.
  test('leaves the voice without a measure rest where the grace rest states a duration', () => {
    const { mnx } = convertValid(
      inMeasure(
        '<note><grace/><rest measure="yes"/><duration>16</duration><voice>1</voice>' +
          '<type>whole</type></note>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toBeUndefined()
  })

  const FOUR_FOUR = '<attributes><time><beats>4</beats><beat-type>4</beat-type></time></attributes>'
  const unmarked = (duration: number) =>
    `<note><grace/><rest/><duration>${String(duration)}</duration><voice>1</voice></note>`

  test('converts an unmarked grace rest that states the length of the measure as a grace rest', () => {
    const { mnx, warnings } = convertValid(inMeasure(FOUR_FOUR + unmarked(16) + note))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.content).toEqual([
      expect.objectContaining({
        type: 'grace',
        content: [expect.objectContaining({ duration: { base: 'whole' }, rest: {} })],
      }),
      expect.objectContaining({ duration: { base: 'quarter' } }),
    ])
    expect(sequence?.fullMeasure).toBeUndefined()
    expect(warnings).toEqual([])
  })

  test('refuses a grace rest whose length no note value writes, as it does a grace note', () => {
    expect(readFailure(inMeasure(unmarked(5) + note)).detail).toBe(
      'A <note> states no <type>, and lasts 5/16 of a whole note, which no note value can write.',
    )
  })
})

// MusicXML requires a <duration> on every note that is not a grace note. A
// measure rest without one lasts its written value, as any other note does.
describe('a measure rest with no duration', () => {
  const rest = '<note><rest measure="yes"/><voice>1</voice><type>quarter</type></note>'
  const grace =
    '<note><grace/><pitch><step>D</step><octave>5</octave></pitch>' +
    '<type>eighth</type><voice>1</voice></note>'

  const voiceTwo =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
    '<voice>2</voice><type>quarter</type></note>'
  const stated = rest.replace('<voice>', '<duration>4</duration><voice>')

  test.each([
    ['alone', ''],
    ['followed by a grace note', grace],
  ])('converts as the same rest with a duration, %s', (_, after) => {
    expect(convertValid(inMeasure(rest + after + voiceTwo)).mnx).toEqual(
      convertValid(inMeasure(stated + after + voiceTwo)).mnx,
    )
  })

  // A bar of silence is drawn as a whole rest in any meter, so the rest lasts
  // the measure the time signature states, not the whole it is drawn as.
  const inThreeFour = (body: string) =>
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>4</divisions><time><beats>3</beats><beat-type>4</beat-type>' +
    `</time>${TREBLE}</attributes>${body}</measure></part></score-partwise>`
  const wholeRest = (body = '') =>
    `<note><rest measure="yes"/><voice>1</voice><type>whole</type>${body}</note>`
  const threeQuarters =
    '<backup><duration>12</duration></backup>' +
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>12</duration>' +
    '<voice>2</voice><type>half</type><dot/></note>'

  test('lasts the measure in 3/4 on the sequence', () => {
    const withDuration = wholeRest().replace('<voice>', '<duration>12</duration><voice>')

    expect(convertValid(inThreeFour(wholeRest() + threeQuarters)).mnx).toEqual(
      convertValid(inThreeFour(withDuration + threeQuarters)).mnx,
    )
  })

  // A rest kept as an event lasts the measure. An MNX event is drawn as the
  // value it lasts, so the whole it is drawn as is reported as lost.
  test.each([
    ['for its lyric', wholeRest('<lyric><text>la</text></lyric>')],
    ['with a grace note before', grace + wholeRest()],
    ['with a grace note after', wholeRest() + grace],
  ])('writes the measure’s length where the rest is kept as an event %s', (_, body) => {
    const withDuration = body.replace('<voice>1</voice><type>whole', '<duration>12</duration>$&')
    const { mnx, warnings } = convertValid(inThreeFour(body))
    const rest = mnx.parts[0]?.measures[0]?.sequences[0]?.content.find(
      (item) => !('type' in item && item.type === 'grace'),
    )

    expect(rest).toMatchObject({ duration: { base: 'half', dots: 1 }, rest: {} })
    expect(convertValid(inThreeFour(withDuration)).mnx).toEqual(mnx)
    expect(warnings.map((w) => [w.code, w.message])).toEqual([
      [
        'unrepresentable:rest-value',
        'A rest is drawn as a whole but lasts a dotted half, and stays an event. An MNX ' +
          'event is drawn as the value it lasts, so the rest is converted as a dotted half, ' +
          'and the value it is drawn as is not.',
      ],
    ])
  })

  // No note value lasts 5/4, so the rest is written as the whole it is drawn
  // as, and how long it lasts is what is lost.
  test('writes the drawn value where no note value lasts the measure', () => {
    const { mnx, warnings } = convertValid(
      inThreeFour(wholeRest('<lyric><text>la</text></lyric>')).replace(
        '<beats>3</beats>',
        '<beats>5</beats>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.content).toMatchObject([
      { duration: { base: 'whole' }, rest: {} },
    ])
    expect(warnings.map((w) => w.code)).toEqual(['inconsistent:duration'])
  })
})

// Chant editions are written senza misura, where no time signature says how
// long a measure runs. A part resting through such a measure is one rest
// carrying no <type>, often longer than any note value can write. MNX states
// a rest filling the measure on the sequence, which needs no length, so that
// is where such a rest goes.
describe('a rest with no value filling an unmeasured measure', () => {
  const unmeasured = (body: string) =>
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>4</divisions><time><senza-misura/></time></attributes>' +
    `${body}</measure></part></score-partwise>`
  const rest = (units: number) =>
    `<note><rest/><duration>${String(units)}</duration><voice>1</voice></note>`

  test('writes it as the rest of the voice’s measure', () => {
    const { mnx, warnings } = convertValid(unmeasured(rest(11)))

    expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
      { voice: '1', content: [], fullMeasure: {} },
    ])
    expect(warnings.map((w) => w.code)).toEqual([
      'unrepresentable:senza-misura',
      'unrepresentable:rest-length',
    ])
  })

  test('names the length it does not state', () => {
    const { warnings } = convertValid(unmeasured(rest(11)))

    expect(warnings[1]?.message).toContain('11/16 of a whole note')
  })

  // A length a note value can write needs none of this: the rest is the event
  // it is written as.
  test('leaves a rest a note value can write as an event', () => {
    const { mnx, warnings } = convertValid(unmeasured(rest(4)))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toHaveLength(1)
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:senza-misura'])
  })

  // A <forward> moves the cursor without the voice sounding, so the rest
  // after one does not open the measure even where the voice holds nothing.
  test('refuses a rest a forward moved the cursor past', () => {
    let thrown = ''
    try {
      convertMusicXML(unmeasured('<forward><duration>4</duration></forward>' + rest(11)))
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error)
    }

    expect(thrown).toContain('no note value can write')
  })

  // The rest is read as the measure's only where the source states no value
  // for it. One drawn as a whole says what it is, and the two lengths are the
  // source disagreeing with itself.
  test('leaves a rest drawn with a value an event', () => {
    const { mnx, warnings } = convertValid(
      unmeasured('<note><rest/><duration>11</duration><voice>1</voice><type>whole</type></note>'),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual([
      'unrepresentable:senza-misura',
      'inconsistent:duration',
    ])
  })

  // With no <divisions> anywhere, the length of the duration is a guess, so it
  // cannot rest a measure.
  test('refuses where no divisions said how long the duration is', () => {
    let thrown = ''
    try {
      convertMusicXML(
        '<score-partwise><part id="P1"><measure number="1">' +
          '<attributes><time><senza-misura/></time></attributes>' +
          rest(11) +
          '</measure></part></score-partwise>',
      )
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error)
    }

    expect(thrown).toContain('no <divisions> ever said how long its <duration> is')
  })

  // A rest reached after the voice has sounded covers what is left of the
  // measure, not the measure, and nothing says how long that is.
  test('refuses a rest the voice does not open with', () => {
    let thrown = ''
    try {
      convertMusicXML(
        unmeasured(
          '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
            '<type>quarter</type><voice>1</voice></note>' +
            rest(11),
        ),
      )
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error)
    }

    expect(thrown).toContain('no note value can write')
  })

  // A rest lasting exactly what the time signature states loses nothing by
  // going on the sequence, whatever note values can write: the measure says
  // how long it runs.
  test('says nothing about a rest filling an irregular measure', () => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions><time><beats>5</beats><beat-type>4</beat-type>' +
        '</time></attributes>' +
        rest(20) +
        '</measure></part></score-partwise>',
    )

    expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
      { voice: '1', content: [], fullMeasure: {} },
    ])
    expect(warnings).toEqual([])
  })

  // A measure longer than its time signature says is the source's own
  // measure, and a hidden part rests through one with a bare rest of that
  // length. There is no event to write it as either, so it rests the measure
  // the same way, and the length is reported.
  test('rests a measure longer than its time signature', () => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type>' +
        '</time></attributes>' +
        rest(20) +
        '</measure></part></score-partwise>',
    )

    expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
      { voice: '1', content: [], fullMeasure: {} },
    ])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-length'])
    expect(warnings[0]?.message).toContain('no note value can write that length')
  })
})

// A rest lasting exactly the measure is the measure's rest, even where the
// source leaves measure="yes" off. It has to be where the measure begins:
// exporters fill the bar behind a note that overruns the barline with a rest
// of the measure's length, and that one rests what is left of the measure.
describe('a rest lasting exactly the measure', () => {
  const metered = (body: string) =>
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type>' +
    `</time>${TREBLE}</attributes>${body}</measure></part></score-partwise>`
  const rest = '<note><rest/><duration>16</duration><voice>1</voice></note>'

  test('rests the measure where it opens the measure', () => {
    const { mnx, warnings } = convertValid(metered(rest))

    expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
      { voice: '1', content: [], fullMeasure: {} },
    ])
    expect(warnings).toEqual([])
  })

  // A part can hold two measures' worth of rest in one measure where the
  // other parts hold one. Only the first opens the measure.
  test('rests the measure once where a second such rest follows it', () => {
    const { mnx, warnings } = convertValid(metered(rest + rest))

    expect(mnx.parts[0]?.measures[0]?.sequences).toEqual([
      { voice: '1', content: [], fullMeasure: {} },
    ])
    expect(warnings.map((w) => w.code)).toEqual(['redundant:rest'])
  })

  // A <backup> reaching further back than the measure has run writes what
  // follows at the measure start, so the rest after one opens the measure.
  test('rests the measure after a backup that reached past the start', () => {
    const { mnx, warnings } = convertValid(
      metered(
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration>' +
          '<voice>1</voice><type>half</type></note>' +
          '<backup><duration>32</duration></backup>' +
          '<note><rest/><duration>16</duration><voice>2</voice></note>',
      ),
    )
    const resting = mnx.parts[0]?.measures[0]?.sequences[1]

    expect(resting?.fullMeasure).toEqual({})
    expect(resting?.content).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['inconsistent:backup'])
  })

  // A whole rest in 4/4 is drawn as long as it lasts, so nothing about it is
  // left to settle and it converts as the rest it is written as.
  test('leaves a rest drawn as long as the measure an event', () => {
    const { mnx, warnings } = convertValid(
      metered('<note><rest/><duration>16</duration><type>whole</type><voice>1</voice></note>'),
    )
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toHaveLength(1)
    expect(warnings).toEqual([])
  })
})

describe('a rest drawn shorter than the measure it fills', () => {
  // A bar of silence is drawn with a whole rest whatever the meter says, so in
  // 3/2 the drawn value is a whole and the measure lasts a dotted whole.
  const inThreeTwo = (body: string, attributes = '') =>
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>4</divisions><time><beats>3</beats><beat-type>2</beat-type>' +
    `</time>${attributes}${TREBLE}</attributes>${body}</measure></part></score-partwise>`
  const wholeRest =
    '<note><rest>DISPLAY</rest><duration>24</duration><type>whole</type>NOTATIONS</note>'
  const rest = (notations = '', display = '') =>
    wholeRest.replace('NOTATIONS', notations).replace('DISPLAY', display)

  /** The sequence and warnings of a one-measure conversion, with the MNX held. */
  function convert(source: string) {
    const { mnx, warnings } = convertValid(source)
    return { mnx, sequences: mnx.parts[0]?.measures[0]?.sequences ?? [], warnings }
  }

  /** A rest the reading keeps an event: the codes reported, and the MNX legal. */
  function keptAnEvent(source: string) {
    const { sequences, warnings } = convert(source)

    expect(sequences[0]?.fullMeasure).toBeUndefined()
    return warnings.map((w) => w.code)
  }

  test('rests the measure, stating the drawn value beside it', () => {
    const { sequences, warnings } = convert(inThreeTwo(rest()))

    expect(sequences[0]?.fullMeasure).toEqual({ visualDuration: { base: 'whole' } })
    expect(sequences[0]?.content).toEqual([])
    expect(warnings).toEqual([])
  })

  // MNX's full-measure rest carries a pause and a height of its own, so
  // neither keeps the rest an event.
  test('carries a fermata held over the rest', () => {
    const { sequences, warnings } = convert(inThreeTwo(rest('<notations><fermata/></notations>')))

    expect(sequences[0]?.fullMeasure).toEqual({
      visualDuration: { base: 'whole' },
      fermata: {},
    })
    expect(warnings).toEqual([])
  })

  test('carries the height the rest is pinned to', () => {
    const { sequences, warnings } = convert(
      inThreeTwo(rest('', '<display-step>D</display-step><display-octave>5</display-octave>')),
    )

    expect(sequences[0]?.fullMeasure).toMatchObject({ staffPosition: 2 })
    expect(warnings).toEqual([])
  })

  // One voice resting a measure the others sound through is the common case,
  // and only that voice's sequence becomes a rest.
  test('rests one voice of a measure the others sound through', () => {
    const { sequences, warnings } = convert(
      inThreeTwo(
        '<note><rest/><duration>24</duration><type>whole</type><voice>1</voice></note>' +
          '<backup><duration>24</duration></backup>' +
          '<note><pitch><step>C</step><octave>4</octave></pitch><duration>24</duration>' +
          '<type>whole</type><dot/><voice>2</voice></note>',
      ),
    )

    expect(sequences[0]?.fullMeasure).toEqual({ visualDuration: { base: 'whole' } })
    expect(sequences[1]?.fullMeasure).toBeUndefined()
    expect(sequences[1]?.content).toHaveLength(1)
    expect(warnings).toEqual([])
  })

  test('rests each staff of a part on its own', () => {
    const staffRest = (staff: number) =>
      `<note><rest/><duration>24</duration><type>whole</type><voice>${String(staff)}</voice>` +
      `<staff>${String(staff)}</staff></note>`
    const { sequences, warnings } = convert(
      inThreeTwo(
        staffRest(1) + '<backup><duration>24</duration></backup>' + staffRest(2),
        '<staves>2</staves>',
      ),
    )

    expect(sequences.map((sequence) => sequence.staff)).toEqual([1, 2])
    expect(sequences.every((sequence) => sequence.fullMeasure !== undefined)).toBe(true)
    expect(warnings).toEqual([])
  })

  const grace =
    '<note><grace/><pitch><step>C</step><octave>4</octave></pitch><type>eighth</type></note>'

  // A grace note takes none of the measure's time, so either side of the rest
  // it stands on, the rest lasts the measure.
  test.each([
    ['after', rest() + grace],
    ['before', grace + rest()],
  ])(
    'reports the drawn value where the rest is not the whole of its voice, a grace note %s',
    (_, body) => {
      expect(keptAnEvent(inThreeTwo(body))).toEqual(['unrepresentable:rest-value'])
    },
  )

  test('reports the drawn value where the rest stands, before what follows it', () => {
    const codes = keptAnEvent(
      inThreeTwo(
        rest() +
          '<note><grace/><pitch><step>C</step><octave>4</octave></pitch><type>eighth</type>' +
          '<notations><other-notation type="single"/></notations></note>',
      ),
    )

    expect(codes).toEqual(['unrepresentable:rest-value', 'unrepresentable:element'])
  })

  // Read as the whole it is drawn as, the rest would run past 3/4.
  test('writes a whole rest lasting 3/4 after a grace note as the value it lasts', () => {
    const { sequences, warnings } = convert(
      inThreeTwo(grace + rest())
        .replace(
          '<beats>3</beats><beat-type>2</beat-type>',
          '<beats>3</beats><beat-type>4</beat-type>',
        )
        .replace('<duration>24</duration>', '<duration>12</duration>'),
    )

    expect(sequences[0]?.content.map((item) => item.type ?? item.duration)).toEqual([
      'grace',
      { base: 'half', dots: 1 },
    ])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-value'])
  })

  // A rest written after the measure start lasts what is left of it at most,
  // so the measure-long duration it states is the source's slip, and the
  // value it is drawn as stands.
  test.each([
    [
      'after a note',
      '<note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration>' +
        '<type>half</type></note>' +
        rest(),
    ],
    [
      'where the cursor stands past the start',
      '<note><pitch><step>C</step><octave>4</octave></pitch><duration>24</duration>' +
        '<voice>1</voice><type>whole</type><dot/></note>' +
        '<backup><duration>20</duration></backup>' +
        rest().replace('</note>', '<voice>2</voice></note>'),
    ],
  ])('keeps the drawn value of a rest written %s', (_, body) => {
    const { mnx, warnings } = convert(inThreeTwo(body))
    const sequences = mnx.parts[0]?.measures[0]?.sequences ?? []
    const rests = sequences.flatMap((sequence) =>
      sequence.content.flatMap((item) => ('rest' in item ? [item.duration] : [])),
    )

    expect(rests).toEqual([{ base: 'whole' }])
    expect(warnings.map((w) => w.code)).toContain('inconsistent:duration')
  })

  // A grace note takes none of the measure's time, so a rest written as one
  // never fills the measure, and the report stays where it is written.
  test('leaves a rest written as a grace note alone', () => {
    const codes = keptAnEvent(inThreeTwo(rest().replace('<note>', '<note><grace/>')))

    expect(codes).toEqual(['inconsistent:duration'])
  })

  // With no <divisions> the duration is read against an assumed one, so
  // nothing knows the rest lasts the measure.
  test('leaves a rest an event where nothing said how long a division is', () => {
    const { warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><time><beats>3</beats><beat-type>2</beat-type></time>' +
        `${TREBLE}</attributes>${rest()}</measure></part></score-partwise>`,
    )

    expect(warnings.map((w) => w.code)).toContain('missing:divisions')
    expect(warnings.map((w) => w.code)).toContain('inconsistent:duration')
  })

  test('keeps a rest carrying a marking an event', () => {
    const codes = keptAnEvent(
      inThreeTwo(rest('<notations><articulations><staccato/></articulations></notations>')),
    )

    expect(codes).toEqual(['unrepresentable:rest-value'])
  })

  test('keeps a rest drawn with a stem an event', () => {
    const codes = keptAnEvent(
      inThreeTwo(rest().replace('<type>whole</type>', '<type>whole</type><stem>down</stem>')),
    )

    expect(codes).toEqual(['unrepresentable:rest-value'])
  })

  test('keeps a rest drawn under a beam an event', () => {
    const codes = keptAnEvent(
      inThreeTwo(rest().replace('</note>', '<beam number="1">begin</beam></note>')),
    )

    expect(codes).toEqual(['unrepresentable:rest-value'])
  })

  test('keeps a rest marked as rolled an event', () => {
    const { sequences, warnings } = convert(
      inThreeTwo(rest('<notations><arpeggiate/></notations>')),
    )

    expect(sequences[0]?.fullMeasure).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual([
      'unrepresentable:rest-value',
      'unsupported:element',
    ])
    // A roll runs between notes, and a rest has none. It is not a chord on a
    // kit, which has notes but no pitches to order them by.
    expect(warnings[1]?.message).toContain('A rest is marked as rolled')
  })

  test('rests the measure beside a chord another voice rolls', () => {
    const rolledNote = (step: string, chord: string) =>
      `<note>${chord}<pitch><step>${step}</step><octave>4</octave></pitch>` +
      '<duration>24</duration><voice>2</voice><type>whole</type><dot/>' +
      '<notations><arpeggiate/></notations></note>'
    const { sequences, warnings } = convert(
      inThreeTwo(
        rest().replace('</note>', '<voice>1</voice></note>') +
          '<backup><duration>24</duration></backup>' +
          rolledNote('C', '') +
          rolledNote('E', '<chord/>'),
      ),
    )

    expect(sequences[0]?.fullMeasure).toEqual({ visualDuration: { base: 'whole' } })
    expect(warnings).toEqual([])
  })

  test('keeps a rest a slur reaches an event', () => {
    const codes = keptAnEvent(
      inThreeTwo(rest('<notations><slur type="start" number="1"/></notations>')),
    )

    expect(codes).toEqual(['inconsistent:duration', 'unclosed:spanner'])
  })

  test('keeps a rest an event where its slur shares the notations with a fermata', () => {
    const codes = keptAnEvent(
      inThreeTwo(rest('<notations><fermata/><slur type="start" number="1"/></notations>')),
    )

    expect(codes).toEqual(['inconsistent:duration', 'unclosed:spanner'])
  })

  // The measure rest stands and the extra is discarded, but the extra still
  // disagreed with itself, and that disagreement is reported where it stands.
  test('reports the drawn value of a rest written over the measure rest', () => {
    const { warnings } = convert(
      inThreeTwo(
        '<note><rest measure="yes"/><duration>24</duration></note>' +
          '<backup><duration>24</duration></backup>' +
          rest(),
      ),
    )

    expect(warnings.map((w) => w.code)).toEqual(['inconsistent:duration', 'redundant:rest'])
  })

  test('keeps a rest carrying a lyric an event', () => {
    const codes = keptAnEvent(
      inThreeTwo(rest().replace('</note>', '<lyric><text>ah</text></lyric></note>')),
    )

    expect(codes).toEqual(['unrepresentable:rest-value'])
  })
})

// A rest the source marks as the measure's is the measure's rest only where
// it is the whole of its voice. Early-music editions bar their parts at
// different lengths and pad a voice with a marked whole rest before or after
// the notes it sings.
// Where the source states the value the rest is drawn as, the rest can stand
// as an ordinary event, so which reading holds waits until the voice is whole.
describe("a rest marked as the measure's standing beside other notes", () => {
  const marked =
    '<note><rest measure="yes"/><duration>16</duration><type>whole</type>' +
    '<voice>1</voice></note>'
  const note = (duration: number, value: string) =>
    '<note><pitch><step>C</step><octave>4</octave></pitch>' +
    `<duration>${String(duration)}</duration><type>${value}</type><voice>1</voice></note>`

  test('keeps the rest an event where the voice has already sounded', () => {
    const { mnx, warnings } = convertValid(inMeasure(note(8, 'half') + marked))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toHaveLength(2)
    expect(warnings).toEqual([])
  })

  test('keeps the rest an event where notes follow it', () => {
    const { mnx, warnings } = convertValid(inMeasure(marked + note(4, 'quarter')))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toBeUndefined()
    expect(sequence?.content).toHaveLength(2)
    expect(warnings).toEqual([])
  })

  // Early-music editions pad a voice with a marked whole rest lasting less
  // than the measure. An MNX event is drawn as the value it lasts.
  test('writes a marked rest lasting less than the measure as the value it lasts', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<attributes><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' +
          marked.replace('<duration>16</duration>', '<duration>8</duration>') +
          note(8, 'half'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.content).toMatchObject([
      { duration: { base: 'half' }, rest: {} },
      { duration: { base: 'half' } },
    ])
    expect(warnings.map((w) => [w.code, w.message])).toEqual([
      [
        'unrepresentable:rest-value',
        'A rest is drawn as a whole but lasts a half, and stays an event. An MNX event is ' +
          'drawn as the value it lasts, so the rest is converted as a half, and the value it ' +
          'is drawn as is not.',
      ],
    ])
  })

  // Inside a tuplet the <duration> is the time the rest is played in, which
  // the ratio already scales its written value to. A rest lasting another
  // time is reported as any note in the tuplet is.
  test.each([
    ['lasting what its ratio gives it', 3],
    ['lasting another time', 2],
  ])('writes a marked rest inside a tuplet %s as it writes an unmarked one', (_, units) => {
    const duplet = (bracket: string, body: string, duration = 3) =>
      `<note>${body}<duration>${String(duration)}</duration><voice>1</voice>` +
      '<type>eighth</type><time-modification><actual-notes>2</actual-notes>' +
      '<normal-notes>3</normal-notes></time-modification>' +
      `<notations><tuplet type="${bracket}"/></notations></note>`
    const source = (rest: string) =>
      inMeasure(
        '<attributes><time><beats>6</beats><beat-type>8</beat-type></time></attributes>' +
          duplet('start', '<pitch><step>C</step><octave>4</octave></pitch>') +
          duplet('stop', rest, units) +
          note(6, 'quarter').replace('</type>', '</type><dot/>'),
      )
    const marked = convertValid(source('<rest measure="yes"/>'))
    const plain = convertValid(source('<rest/>'))

    expect(marked.mnx).toEqual(plain.mnx)
    expect(marked.warnings).toEqual(plain.warnings)
    expect(marked.warnings.some((w) => w.code === 'inconsistent:duration')).toBe(units !== 3)
  })

  test('writes a marked rest that is the only note of a tuplet as it writes an unmarked one', () => {
    const source = (rest: string) =>
      inMeasure(
        '<attributes><time><beats>2</beats><beat-type>4</beat-type></time></attributes>' +
          `<note>${rest}<duration>8</duration><voice>1</voice><type>half</type><dot/>` +
          '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
          '<normal-type>quarter</normal-type></time-modification>' +
          '<notations><tuplet type="start"/><tuplet type="stop"/></notations></note>',
      )
    const marked = convertValid(source('<rest measure="yes"/>'))
    const plain = convertValid(source('<rest/>'))

    expect(plain.mnx.parts[0]?.measures[0]?.sequences[0]?.content[0]).toMatchObject({
      type: 'tuplet',
    })
    expect(marked.mnx).toEqual(plain.mnx)
    expect(marked.warnings).toEqual(plain.warnings)
  })

  test('rests the measure where the rest is the whole of the voice', () => {
    const { mnx, warnings } = convertValid(inMeasure(marked))
    const sequence = mnx.parts[0]?.measures[0]?.sequences[0]

    expect(sequence?.fullMeasure).toEqual({ visualDuration: { base: 'whole' } })
    expect(sequence?.content).toEqual([])
    expect(warnings).toEqual([])
  })

  // Without a written value there is no event for the rest to fall back to,
  // so the mark is taken as written and the voice cannot hold both.
  test('refuses where the source states no value to draw the rest as', () => {
    let thrown = ''
    try {
      convertMusicXML(
        inMeasure(
          note(8, 'half') +
            '<note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>',
        ),
      )
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error)
    }

    expect(thrown).toContain('both a rest that fills the measure and notes in it')
  })
})

// A grace note that opens a tuplet leaves a tuplet at the measure start, not
// a grace group. The voice then holds something other than grace notes, so a
// rest after it does not open the voice.
describe('a rest after a grace note that opens a tuplet', () => {
  const inFourFour = (body: string) =>
    '<score-partwise><part id="P1"><measure number="1"><attributes><divisions>2</divisions>' +
    '<time><beats>4</beats><beat-type>4</beat-type></time></attributes>' +
    `${body}</measure></part></score-partwise>`
  const grace = (step: string, tuplet?: string) =>
    `<note><grace/><pitch><step>${step}</step><octave>4</octave></pitch><voice>1</voice>` +
    '<type>eighth</type>' +
    (tuplet === undefined
      ? ''
      : '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
        `</time-modification><notations><tuplet type="${tuplet}"/></notations>`) +
    '</note>'

  test('keeps a rest with no value lasting the measure as an event', () => {
    const { mnx } = convertValid(
      inFourFour(
        grace('E', 'start') + '<note><rest/><duration>8</duration><voice>1</voice></note>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toBeUndefined()
  })

  test('refuses a measure rest inside the tuplet, after another grace note', () => {
    const rest = '<note><rest measure="yes"/><duration>8</duration><voice>1</voice></note>'

    expect(() => convertMusicXML(inFourFour(grace('D') + grace('E', 'start') + rest))).toThrow(
      'A rest that fills the measure is inside a <tuplet>.',
    )
  })
})

// Some exporters write the first measure of a multi-measure rest twice over
// in a voice: rests with a value lasting the measure, then one rest with no
// value lasting as long again.
describe('a rest repeating the rests before it in a multi-measure rest', () => {
  // The two measures after the first are the rest of the multi-measure rest.
  const resting = (number: number) =>
    `<measure number="${String(number)}"><note><rest measure="yes"/><duration>16</duration>` +
    '<voice>1</voice></note></measure>'
  const opening = (style: string, body: string) =>
    '<score-partwise><part id="P1"><measure number="1"><attributes><divisions>4</divisions>' +
    `<time><beats>4</beats><beat-type>4</beat-type></time>${style}</attributes>` +
    `${body}</measure>${resting(2)}${resting(3)}</part></score-partwise>`
  const multiRest = '<measure-style><multiple-rest>3</multiple-rest></measure-style>'
  const rest = (duration: number, type?: string) =>
    `<note><rest/><duration>${String(duration)}</duration><voice>1</voice>` +
    (type === undefined ? '' : `<type>${type}</type>`) +
    '</note>'
  const durations = (mnx: ReturnType<typeof convertValid>['mnx']) =>
    mnx.parts[0]?.measures[0]?.sequences[0]?.content.flatMap((item) =>
      'duration' in item ? [item.duration] : [],
    )

  test('drops a rest with no value repeating a whole rest, reporting it', () => {
    const { mnx, warnings } = convertValid(opening(multiRest, rest(16, 'whole') + rest(16)))

    expect(durations(mnx)).toEqual([{ base: 'whole' }])
    expect(warnings.map((warning) => [warning.code, warning.context.measure])).toEqual([
      ['redundant:rest', 1],
    ])
    expect(warnings[0]?.message).toBe(
      'A rest with no <type> lasts as long as the rests before it in its voice, in the first ' +
        'measure of a multi-measure rest. It writes the measure a second time, and is not ' +
        'converted.',
    )
  })

  test('reports what the dropped rest carries', () => {
    const { warnings } = convertValid(
      opening(
        multiRest,
        rest(16, 'whole') + rest(16).replace('</note>', '<notations><fermata/></notations></note>'),
      ),
    )

    expect(warnings.map((warning) => [warning.code, warning.element, warning.message])).toEqual([
      expect.arrayContaining(['redundant:rest', 'rest']),
      [
        'redundant:rest',
        'fermata',
        'A <fermata> on a rest repeating the rests before it in the first measure of a ' +
          'multi-measure rest is not converted.',
      ],
    ])
  })

  test('reads a <backup> over a voice whose rest is dropped from where the source stands', () => {
    const { mnx, warnings } = convertValid(
      opening(
        multiRest,
        rest(16, 'whole') +
          rest(16) +
          '<backup><duration>32</duration></backup>' +
          rest(16, 'whole').replace('<voice>1</voice>', '<voice>2</voice>') +
          rest(16).replace('<voice>1</voice>', '<voice>2</voice>'),
      ),
    )
    const sequences = mnx.parts[0]?.measures[0]?.sequences ?? []

    expect(sequences.map((sequence) => sequence.content.length)).toEqual([1, 1])
    expect(warnings.map((warning) => warning.code)).toEqual(['redundant:rest', 'redundant:rest'])
  })

  test('reads a <multiple-rest> in a later <attributes> of the measure', () => {
    const { mnx } = convertValid(
      opening('', `<attributes>${multiRest}</attributes>` + rest(16, 'whole') + rest(16)),
    )

    expect(durations(mnx)).toEqual([{ base: 'whole' }])
  })

  // A rest kept beside the rests before it runs the voice past the time
  // signature, so the score is refused where the rest is not dropped.
  const triplet = (tuplet: string) =>
    '<note><rest/><duration>4</duration><voice>1</voice><type>quarter</type>' +
    '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
    `</time-modification>${tuplet}</note>`
  const note =
    '<note><pitch><step>C</step><octave>5</octave></pitch><duration>16</duration>' +
    '<voice>1</voice><type>whole</type></note>'
  test.each([
    [
      'in a measure whose <measure-style> opens no multi-measure rest',
      '<measure-style><slash type="start"/></measure-style>',
      rest(16, 'whole') + rest(16),
    ],
    [
      'written after the cursor moves past the rests before it',
      multiRest,
      rest(16, 'whole') + '<forward><duration>4</duration></forward>' + rest(16),
    ],
    [
      'written after a gap that ends where it would repeat them',
      multiRest,
      rest(8, 'half') + '<forward><duration>8</duration></forward>' + rest(16),
    ],
    [
      'after rests in a tuplet',
      multiRest,
      triplet('<notations><tuplet type="start"/></notations>') +
        triplet('') +
        triplet('<notations><tuplet type="stop"/></notations>') +
        rest(4, 'quarter') +
        rest(16),
    ],
    ['in a measure that opens no multi-measure rest', '', rest(16, 'whole') + rest(16)],
    ['lasting other than the rests before it', multiRest, rest(16, 'whole') + rest(8)],
    ['with a value', multiRest, rest(16, 'whole') + rest(16, 'whole')],
    ['after a note', multiRest, note + rest(16)],
    [
      'after a grace rest',
      multiRest,
      rest(16, 'whole') +
        '<note><grace/><rest/><voice>1</voice><type>eighth</type></note>' +
        rest(16),
    ],
    [
      'in a voice that sounds a note further on',
      multiRest,
      rest(16, 'whole') + rest(16) + '<backup><duration>32</duration></backup>' + note,
    ],
  ])('keeps a rest %s', (_, style, body) => {
    expect(readFailure(opening(style, body)).detail).toContain('past the 4/4')
  })

  test('keeps a rest written back over the rests before it', () => {
    const { warnings } = convertValid(
      opening(multiRest, rest(16, 'whole') + '<backup><duration>8</duration></backup>' + rest(8)),
    )

    expect(warnings.map((w) => w.code)).not.toContain('redundant:rest')
  })

  test.each([
    ['a slur stop', '<duration>16</duration>', '<notations><slur type="stop"/></notations>'],
    ['a lyric and no <duration>', '', '<lyric><text>la</text></lyric>'],
    ['nothing and no <duration>', '', ''],
  ])('drops a marked rest repeating a marked rest with %s', (_, duration, carried) => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1"><attributes><divisions>4</divisions>' +
        '<time><beats>4</beats><beat-type>4</beat-type></time></attributes>' +
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration>' +
        '<voice>1</voice><type>whole</type><notations><slur type="start"/></notations></note>' +
        `</measure><measure number="2"><attributes>${multiRest}</attributes>` +
        `<note><rest measure="yes"/>${duration}<voice>1</voice><type>whole</type>${carried}</note>` +
        '<note><rest measure="yes"/><duration>16</duration><voice>1</voice></note></measure>' +
        '<measure number="3"><note><rest measure="yes"/><duration>16</duration><voice>1</voice>' +
        '</note></measure></part></score-partwise>',
    )

    expect(mnx.parts[0]?.measures).toHaveLength(3)
    expect(warnings.filter((w) => w.code === 'redundant:rest')).toHaveLength(1)
  })

  test('drops every rest repeating the same rests', () => {
    const { mnx, warnings } = convertValid(
      opening(
        multiRest,
        rest(16, 'whole') + rest(16) + '<backup><duration>16</duration></backup>' + rest(16),
      ),
    )

    expect(durations(mnx)).toEqual([{ base: 'whole' }])
    expect(warnings.map((w) => w.code)).toEqual(['redundant:rest', 'redundant:rest'])
  })

  test.each([
    [
      'after another rest with no <type>',
      rest(8, 'half') +
        rest(4) +
        '<backup><duration>12</duration></backup>' +
        rest(8, 'half') +
        rest(8),
    ],
    [
      'after a rest that does not follow the ones before it',
      rest(8, 'half') + '<backup><duration>4</duration></backup>' + rest(4, 'quarter') + rest(8),
    ],
  ])('keeps a rest %s', (_, body) => {
    const { warnings } = convertValid(opening(multiRest, body))

    expect(warnings.map((w) => w.code)).not.toContain('redundant:rest')
  })

  test('reads no rests before a rest lasting nothing at the start of the voice', () => {
    const { warnings } = convertValid(opening(multiRest, rest(0) + rest(16)))

    expect(warnings.map((w) => w.message)).not.toContainEqual(
      expect.stringContaining('as long as the rests before it'),
    )
  })

  test('keeps a rest after a rest with no <type>', () => {
    const { mnx, warnings } = convertValid(opening(multiRest, rest(4) + rest(4) + rest(8)))

    expect(durations(mnx)).toEqual([{ base: 'quarter' }, { base: 'quarter' }, { base: 'half' }])
    expect(warnings).toEqual([])
  })
})

// A part stating no time signature runs to the barline the score states, so
// its rests are measured against that time signature.
describe('a rest in a part stating no time signature', () => {
  const beside = (rest: string) =>
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>1</divisions>' +
    '<time><beats>3</beats><beat-type>4</beat-type></time></attributes>' +
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>3</duration>' +
    '<type>half</type><dot/></note></measure></part>' +
    '<part id="P2"><measure number="1"><attributes><divisions>1</divisions></attributes>' +
    `${rest}</measure></part></score-partwise>`
  const secondPart = (source: string) => {
    const { mnx, warnings } = convertValid(source)
    return { sequences: mnx.parts[1]?.measures[0]?.sequences, warnings }
  }

  test.each([
    ['a whole rest', '<note><rest/><duration>3</duration><type>whole</type></note>'],
    ['a rest with no <type>', '<note><rest/><duration>3</duration></note>'],
    ['a marked rest with no <duration>', '<note><rest measure="yes"/><type>whole</type></note>'],
  ])('writes %s lasting the measure on the sequence', (_, rest) => {
    const { sequences, warnings } = secondPart(beside(rest))

    expect(sequences).toEqual([
      expect.objectContaining({ content: [], fullMeasure: expect.any(Object) as unknown }),
    ])
    expect(warnings).toEqual([])
  })

  test('writes a rest lasting the measure in an unmetered part on the sequence', () => {
    const { sequences, warnings } = secondPart(
      beside('<note><rest/><duration>3</duration></note>').replace(
        '<divisions>1</divisions></attributes>',
        '<divisions>1</divisions><time><senza-misura/></time></attributes>',
      ),
    )

    expect(sequences).toEqual([expect.objectContaining({ content: [], fullMeasure: {} })])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:senza-misura'])
  })

  // The parts disagree on the time signature, so the rest lasts the measure of
  // one part and runs past the score's, which is the first part's.
  describe('lasting longer than the measure', () => {
    const time = (beats: number) =>
      `<attributes><divisions>1</divisions><time><beats>${String(beats)}</beats>` +
      '<beat-type>4</beat-type></time></attributes>'
    const part = (id: string, ...measures: string[]) =>
      `<part id="${id}">` +
      measures
        .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
        .join('') +
      '</part>'
    const REST = '<note><rest measure="yes"/></note>'
    const GRACE =
      '<note><grace/><pitch><step>C</step><octave>4</octave></pitch><type>eighth</type></note>'
    const NOTE =
      '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>'
    const LYRIC = '<lyric><text>la</text></lyric>'
    const FORWARD = '<forward><duration>1</duration></forward>'
    const BACK = (units: number) => `<backup><duration>${String(units)}</duration></backup>`
    const SENZA = '<attributes><divisions>1</divisions><time><senza-misura/></time></attributes>'
    const whole = (rest = '<rest/>', carried = '', attributes = '') =>
      `<note${attributes}>${rest}<duration>4</duration>${carried}</note>`
    const disagreeing = (
      second: string,
      first = '<attributes><divisions>1</divisions></attributes>',
    ) =>
      `<score-partwise>${part('P1', time(4) + REST, REST)}` +
      `${part('P2', time(4) + REST, time(3) + REST)}` +
      `${part('P3', first + whole(), second)}</score-partwise>`
    const third = (source: string) => {
      const { mnx, warnings } = convertValid(source)
      return {
        sequences: mnx.parts[2]?.measures[1]?.sequences,
        warnings: warnings.filter(({ context }) => context.part === 'P3'),
      }
    }

    test('writes a rest alone in its voice on the sequence, and reports its length', () => {
      const { sequences, warnings } = third(disagreeing(whole()))

      expect(sequences).toEqual([{ content: [], fullMeasure: {} }])
      expect(warnings).toEqual([
        {
          code: 'unrepresentable:rest-length',
          message:
            'A rest lasting a whole is the whole of its voice in this measure, and is longer ' +
            'than the 3/4 in force. MNX states such a rest on the sequence, which carries no ' +
            'length, so the length is not converted.',
          element: 'rest',
          attribute: undefined,
          context: { part: 'P3', measure: 2, line: 1 },
        },
      ])
    })

    test('keeps a fermata and a height on the sequence', () => {
      const { sequences, warnings } = third(
        disagreeing(
          whole(
            '<rest><display-step>D</display-step><display-octave>5</display-octave></rest>',
            '<notations><fermata/></notations>',
          ),
          `<attributes><divisions>1</divisions>${TREBLE}</attributes>`,
        ),
      )

      expect(sequences).toEqual([
        { content: [], fullMeasure: { staffPosition: 2, fermata: expect.any(Object) as unknown } },
      ])
      expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-length'])
    })

    // The time signature before an unmetered measure is not the measure's own.
    test('writes one in an unmetered measure on the sequence', () => {
      const { mnx, warnings } = convertValid(
        `<score-partwise>${part('P1', time(3) + REST, SENZA + whole())}</score-partwise>`,
      )

      expect(mnx.parts[0]?.measures[1]?.sequences).toEqual([{ content: [], fullMeasure: {} }])
      expect(warnings.map((w) => w.code)).toEqual([
        'unrepresentable:senza-misura',
        'unrepresentable:rest-length',
      ])
    })

    // Nothing is drawn for it, so it is a silence as long as the measure.
    test('writes a hidden one as a space of the measure, and reports nothing', () => {
      const { sequences, warnings } = third(disagreeing(whole('<rest/>', '', ' print-object="no"')))

      expect(sequences).toEqual([{ content: [{ type: 'space', duration: [3, 4] }] }])
      expect(warnings).toEqual([])
    })

    test.each([
      ['beside another rest', whole() + '<note><rest/><duration>1</duration></note>'],
      [
        'with a lyric beside another rest',
        whole('<rest/>', LYRIC) + '<note><rest/><duration>1</duration></note>',
      ],
      [
        'after a grace note and before another rest',
        GRACE + whole() + '<note><rest/><duration>1</duration></note>',
      ],
      ['before a note', whole() + NOTE],
      [
        'after silence',
        '<forward><duration>1</duration></forward>' + '<note><rest/><duration>4</duration></note>',
      ],
      ['drawn with a value', whole('<rest/>', '<type>whole</type>')],
    ])('refuses one %s', (_, second) => {
      expect(readFailure(disagreeing(second)).detail).toContain('past the 3/4 in force')
    })

    // The rest lasts the measure, and a dotted half writes that. Only an event
    // holds what these carry, or stands beside a grace note.
    describe('and kept an event', () => {
      const DOTTED_HALF = { duration: { base: 'half', dots: 1 }, rest: {} }
      const ACCENT = '<notations><articulations><accent/></articulations></notations>'

      test.each([
        ['a lyric', whole('<rest/>', LYRIC), { lyrics: expect.any(Object) as unknown }],
        ['an accent', whole('<rest/>', ACCENT), { markings: { accent: {} } }],
        ['a stem', whole('<rest/>', '<stem>up</stem>'), { stemDirection: 'up' }],
        [
          'a lyric, where no note value writes its length',
          whole('<rest/>', LYRIC).replace('>4<', '>5<'),
          { lyrics: expect.any(Object) as unknown },
        ],
      ])('writes one that carries %s as an event of the measure', (_, second, carried) => {
        const { sequences, warnings } = third(disagreeing(second))

        expect(sequences).toEqual([{ content: [{ ...DOTTED_HALF, ...carried }] }])
        expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-length'])
      })

      test('reports the length of one it writes as an event', () => {
        expect(third(disagreeing(whole('<rest/>', LYRIC))).warnings).toEqual([
          {
            code: 'unrepresentable:rest-length',
            message:
              'A rest lasting a whole is the whole of its voice in this measure, and is longer ' +
              'than the 3/4 in force. MNX treats a measure that runs past its time signature as ' +
              'an error, so the rest is converted as long as the measure.',
            element: 'rest',
            attribute: undefined,
            context: { part: 'P3', measure: 2, line: 1 },
          },
        ])
      })

      test('starts and ends a slur on it', () => {
        const slur = (type: string) => `<notations><slur type="${type}"/></notations>`
        const ends = (first: string, second: string) => {
          const source = disagreeing(second).replace(
            `<attributes><divisions>1</divisions></attributes>${whole()}`,
            `<attributes><divisions>1</divisions></attributes>${first}`,
          )
          const { mnx, warnings } = convertValid(source)
          return {
            events: mnx.parts[2]!.measures.map(({ sequences }) => sequences[0]?.content[0]),
            codes: warnings.filter(({ context }) => context.part === 'P3').map((w) => w.code),
          }
        }
        const { events, codes } = ends(
          NOTE.replace('>1<', '>4<').replace('</note>', `${slur('start')}</note>`),
          whole('<rest/>', slur('stop')),
        )
        const id = (events[1] as { id?: string }).id

        expect(id).toBeDefined()
        expect(events).toMatchObject([{ slurs: [{ target: id }] }, DOTTED_HALF])
        expect(codes).toEqual(['unrepresentable:rest-length'])
        expect(third(disagreeing(whole('<rest/>', slur('start')))).sequences).toEqual([
          { content: [DOTTED_HALF] },
        ])
      })

      test.each([
        ['before', GRACE + whole(), ['grace', DOTTED_HALF]],
        ['after', whole() + GRACE, [DOTTED_HALF, 'grace']],
        [
          'before, where no note value writes its length',
          GRACE + whole().replace('>4<', '>5<'),
          ['grace', DOTTED_HALF],
        ],
        [
          'after, where no note value writes its length',
          whole().replace('>4<', '>5<') + GRACE,
          [DOTTED_HALF, 'grace'],
        ],
      ])('writes one beside a grace note %s it as an event', (_, second, content) => {
        const { sequences, warnings } = third(disagreeing(second))

        expect(sequences).toEqual([
          {
            content: content.map((item) =>
              item === 'grace' ? (expect.objectContaining({ type: 'grace' }) as unknown) : item,
            ),
          },
        ])
        expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-length'])
        expect(warnings[0]?.message).toContain('so the rest is converted as long as the measure')
      })

      // The grace notes after the rest are drawn before the barline it ends at.
      test('places a dynamic between grace notes after it at the barline', () => {
        const forte =
          '<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>'
        const { mnx } = convertValid(disagreeing(whole() + GRACE + forte + GRACE))

        expect(mnx.parts[2]?.measures[1]?.dynamics).toMatchObject([
          { position: { fraction: [3, 4], graceIndex: 1 } },
        ])
      })

      test('writes a hidden one beside a grace note as a space', () => {
        const { sequences, warnings } = third(
          disagreeing(GRACE + whole('<rest/>', '', ' print-object="no"')),
        )

        expect(sequences).toMatchObject([
          { content: [{ type: 'grace' }, { type: 'space', duration: [3, 4] }] },
        ])
        expect(warnings).toEqual([])
      })

      // No note value writes 5/4, so there is no event to hold the lyric.
      describe('in 5/4, which no note value writes', () => {
        const inFive = (second: string) =>
          third(disagreeing(second).replace('>3</beats>', '>5</beats>'))
        const long = (carried = '') => `<note><rest/><duration>6</duration>${carried}</note>`

        test('writes one with a lyric on the sequence, and reports the lyric', () => {
          const { sequences, warnings } = inFive(long(LYRIC))

          expect(sequences).toEqual([{ content: [], fullMeasure: {} }])
          expect(warnings.map((w) => [w.code, w.element])).toEqual([
            ['unrepresentable:rest-length', 'rest'],
            ['unrepresentable:element', 'lyric'],
          ])
        })

        test('writes one beside a grace note as a space of the measure', () => {
          const { sequences, warnings } = inFive(GRACE + long())

          expect(sequences).toMatchObject([
            { content: [{ type: 'grace' }, { type: 'space', duration: [5, 4] }] },
          ])
          expect(warnings.map((w) => w.code)).toEqual([
            'unrepresentable:grace-beside-rest',
            'unrepresentable:rest-length',
          ])
        })
      })

      // A length no note value writes is the measure's rest whatever follows it.
      test('drops a rest after one whose length no note value writes', () => {
        const { sequences, warnings } = third(
          disagreeing(
            whole('<rest/>', LYRIC).replace('>4<', '>5<') +
              '<note><rest/><duration>1</duration></note>',
          ),
        )

        expect(sequences).toMatchObject([{ content: [DOTTED_HALF] }])
        expect(warnings.map((w) => w.code)).toEqual([
          'unrepresentable:rest-length',
          'redundant:rest',
        ])
      })
    })

    // The rest ends at the barline, so what is written after it stands there.
    describe('and a mark written after it', () => {
      const direction = (type: string, offset?: number) =>
        `<direction><direction-type>${type}</direction-type>` +
        `${offset === undefined ? '' : `<offset>${String(offset)}</offset>`}</direction>`
      const FORTE = '<dynamics><f/></dynamics>'
      const BARLINE = { fraction: [3, 4] }
      const measuresOf = (second: string, third?: string) => {
        const source = disagreeing(second)
        const { mnx } = convertValid(
          third === undefined
            ? source
            : source
                .replaceAll(
                  '</measure></part>',
                  `</measure><measure number="3">${REST}</measure></part>`,
                )
                .replace(new RegExp(`${REST}(</measure></part></score-partwise>)$`), `${third}$1`),
        )
        return { part: mnx.parts[2]!.measures, score: mnx.global.measures }
      }
      const dynamicsAt = (second: string, third?: string) =>
        measuresOf(second, third).part.map(({ dynamics }) =>
          dynamics?.map(({ position }) => position.fraction),
        )

      test.each([
        ['at the cursor', whole() + direction(FORTE), [3, 4]],
        ['with an offset of 0', whole() + direction(FORTE, 0), [3, 4]],
        ['after a <forward>', whole() + FORWARD + direction(FORTE), [3, 4]],
        // The offset counts from the end of the rest as the source draws it.
        ['with an offset back to the start', whole() + direction(FORTE, -4), [0, 1]],
        ['with an offset back past the barline', whole() + direction(FORTE, -1), [3, 4]],
        ['with an offset back into the measure', whole() + direction(FORTE, -2), [1, 2]],
        ['after a <backup> into the measure', whole() + BACK(3) + direction(FORTE), [1, 4]],
        ['after a <backup> short of the barline', whole() + BACK(0.5) + direction(FORTE), [3, 4]],
      ])('places a dynamic %s', (_, second, position) => {
        expect(dynamicsAt(second)).toEqual([undefined, [position]])
      })

      test.each([
        ['after the rest', ''],
        ['after a <forward>', FORWARD],
      ])('counts an offset into the next measure from the barline, %s', (_, between) => {
        expect(dynamicsAt(whole() + between + direction(FORTE, 1), REST)).toEqual([
          undefined,
          undefined,
          [[1, 4]],
        ])
      })

      test('counts an offset back from the next measure from the barline', () => {
        expect(dynamicsAt(whole(), direction(FORTE, -1) + REST)).toEqual([
          undefined,
          [[1, 2]],
          undefined,
        ])
      })

      // The rest ends inside the measure, so the offset counts from there.
      test('counts an offset after a shorter rest from the end of the rest', () => {
        const rest = (duration: number) =>
          `<note><rest/><duration>${String(duration)}</duration></note>`

        expect(dynamicsAt(rest(1) + direction(FORTE, 1) + rest(2))).toEqual([undefined, [[1, 2]]])
      })

      test('ends a hairpin at the barline', () => {
        const { part, score } = measuresOf(
          direction('<wedge type="crescendo"/>') + whole() + direction('<wedge type="stop"/>'),
        )

        expect(part[1]?.dynamics).toMatchObject([
          { position: { fraction: [0, 1] }, end: { measure: score[1]?.id, position: BARLINE } },
        ])
      })

      test('places every other mark at the barline', () => {
        const { part, score } = measuresOf(
          whole() +
            direction('<words>dolce</words>') +
            direction(
              '<metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute></metronome>',
            ) +
            '<attributes><clef><sign>F</sign><line>4</line></clef></attributes>' +
            '<sound fine="yes"/>' +
            '<barline location="right"><segno/></barline>',
        )

        expect(part[1]?.text).toMatchObject([{ position: BARLINE }])
        expect(part[1]?.clefs).toMatchObject([{ position: BARLINE }])
        expect(score[1]).toMatchObject({
          tempos: [{ location: BARLINE }],
          fine: { location: BARLINE },
          segno: { location: BARLINE },
        })
      })

      test.each([
        ['marked as the measure’s', '<note><rest measure="yes"/><duration>4</duration></note>'],
        [
          'marked and drawn as a whole',
          '<note><rest measure="yes"/><duration>4</duration><type>whole</type></note>',
        ],
        ['that no note value writes', '<note><rest/><duration>5</duration></note>'],
      ])('places a dynamic after a rest %s in the part’s own time signature', (_, rest) => {
        const { mnx } = convertValid(
          `<score-partwise>${part('P1', time(3) + rest + direction(FORTE))}</score-partwise>`,
        )

        expect(mnx.parts[0]?.measures[0]?.dynamics?.map(({ position }) => position)).toEqual([
          BARLINE,
        ])
      })

      // The next measure draws the sign again, at the same barline.
      test('joins a sign at the barline with the one that opens the next measure', () => {
        const segno = '<barline location="LOCATION"><segno/></barline>'
        const { score } = measuresOf(
          whole() + segno.replace('LOCATION', 'right'),
          segno.replace('LOCATION', 'left') + REST,
        )

        expect(score.map((measure) => measure.segno)).toEqual([
          undefined,
          undefined,
          { location: { fraction: [0, 1] } },
        ])
      })
    })

    test('refuses one in a part that states its own time signature', () => {
      expect(readFailure(disagreeing(time(2) + whole(), time(4))).detail).toContain(
        'past the 3/4 in force',
      )
    })

    // A note value writes it, and it is within the measure, so nothing is lost.
    test('leaves a shorter rest an event', () => {
      const { sequences, warnings } = third(
        disagreeing('<note><rest/><duration>2</duration></note>'),
      )

      expect(sequences).toMatchObject([{ content: [{ duration: { base: 'half' }, rest: {} }] }])
      expect(warnings).toEqual([])
    })
  })

  test('reports an offset past the barline the score states', () => {
    const { warnings } = secondPart(
      beside(
        '<direction><direction-type><dynamics><p/></dynamics></direction-type>' +
          '<offset>4</offset></direction><note><rest/><duration>3</duration></note>',
      ),
    )

    expect(warnings.map((w) => [w.code, w.element])).toEqual([
      ['unrepresentable:element', 'offset'],
    ])
  })
})

// The mark says that the rest fills the measure, so a <duration> past the time
// signature does not make the measure longer.
describe('a rest marked as the measure’s and longer than the time signature', () => {
  const GRACE =
    '<note><grace/><pitch><step>C</step><octave>4</octave></pitch><type>eighth</type></note>'
  const NOTE =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>' +
    '<type>quarter</type></note>'
  const LYRIC = '<lyric><text>la</text></lyric>'
  const ACCENT = '<notations><articulations><accent/></articulations></notations>'
  const SLUR = '<notations><slur type="start"/></notations>'
  const FORWARD = '<forward><duration>1</duration></forward>'
  const DOTTED_HALF = { duration: { base: 'half', dots: 1 }, rest: {} }
  const ANY = expect.any(Object) as unknown
  const GRACE_GROUP = expect.objectContaining({ type: 'grace' }) as unknown

  const rest = (carried = '', duration = 4, attributes = '') =>
    `<note${attributes}><rest measure="yes"/><duration>${String(duration)}</duration>` +
    `${carried}</note>`
  const measureOf = (body: string, beats = 3) =>
    '<score-partwise><part id="P1"><measure number="1"><attributes><divisions>1</divisions>' +
    `<time><beats>${String(beats)}</beats><beat-type>4</beat-type></time></attributes>` +
    `${body}</measure></part></score-partwise>`
  const read = (body: string, beats?: number) => {
    const { mnx, warnings } = convertValid(measureOf(body, beats))
    return { sequences: mnx.parts[0]?.measures[0]?.sequences, warnings }
  }

  describe('with no value stated', () => {
    test('writes one alone in its voice on the sequence, and reports nothing', () => {
      const { sequences, warnings } = read(rest())

      expect(sequences).toEqual([{ content: [], fullMeasure: {} }])
      expect(warnings).toEqual([])
    })

    test.each([
      ['a lyric', rest(LYRIC), { lyrics: ANY }],
      ['a lyric, where no note value writes its length', rest(LYRIC, 5), { lyrics: ANY }],
      ['an accent', rest(ACCENT), { markings: { accent: {} } }],
    ])('writes one that carries %s as an event of the measure', (_, body, carried) => {
      const { sequences, warnings } = read(body)

      expect(sequences).toEqual([{ content: [{ ...DOTTED_HALF, ...carried }] }])
      expect(warnings.map((w) => [w.code, w.element])).toEqual([
        ['unrepresentable:rest-length', 'rest'],
      ])
      expect(warnings[0]?.message).toContain('so the rest is converted as long as the measure')
    })

    test('keeps a slur end on an event of the measure', () => {
      const { sequences, warnings } = read(rest(SLUR))

      expect(sequences).toEqual([{ content: [DOTTED_HALF] }])
      expect(warnings.map((w) => w.code)).toEqual([
        'unrepresentable:rest-length',
        'unclosed:spanner',
      ])
    })

    test('writes one before a grace note as an event of the measure', () => {
      const { sequences, warnings } = read(rest() + GRACE)

      expect(sequences).toEqual([{ content: [DOTTED_HALF, GRACE_GROUP] }])
      expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-length'])
    })

    test('writes one after a grace note as an event of the measure', () => {
      const { sequences, warnings } = read(GRACE + rest())

      expect(sequences).toEqual([{ content: [GRACE_GROUP, DOTTED_HALF] }])
      expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-length'])
    })

    // No note value writes 5/4, so there is no event to hold the lyric.
    test('reports the lyric in 5/4, which no note value writes', () => {
      const { sequences, warnings } = read(rest(LYRIC, 6), 5)

      expect(sequences).toEqual([{ content: [], fullMeasure: {} }])
      expect(warnings.map((w) => [w.code, w.element])).toEqual([
        ['unrepresentable:element', 'lyric'],
      ])
    })

    test('writes one beside a grace note in 5/4 as a space of the measure', () => {
      const { sequences, warnings } = read(GRACE + rest('', 6), 5)

      expect(sequences).toEqual([{ content: [GRACE_GROUP, { type: 'space', duration: [5, 4] }] }])
      expect(warnings.map((w) => w.code)).toEqual([
        'unrepresentable:grace-beside-rest',
        'unrepresentable:rest-length',
      ])
    })

    test.each([
      ['a note after it', rest() + NOTE],
      ['a lyric and a note after it', rest(LYRIC) + NOTE],
      ['a grace note before it and a note after it', GRACE + rest() + NOTE],
      ['a note before it', NOTE + rest()],
    ])('refuses one with %s', (_, body) => {
      expect(readFailure(measureOf(body)).detail).toContain(
        'both a rest that fills the measure and notes in it',
      )
    })

    // The silence before the rest is part of the measure too.
    test('refuses one with a lyric after silence', () => {
      expect(readFailure(measureOf(FORWARD + rest(LYRIC))).detail).toContain('past the 3/4')
    })
  })

  // Such a rest can be an ordinary rest beside notes, which is settled once the
  // voice is whole.
  describe('with a value stated', () => {
    const WHOLE = '<type>whole</type>'
    const LOSSES = [
      ['unrepresentable:rest-value', 'note'],
      ['unrepresentable:rest-length', 'rest'],
    ]
    const HIDDEN = ' print-object="no"'

    test('writes one alone in its voice on the sequence, and reports nothing', () => {
      const { sequences, warnings } = read(rest(WHOLE))

      expect(sequences).toEqual([
        { content: [], fullMeasure: { visualDuration: { base: 'whole' } } },
      ])
      expect(warnings).toEqual([])
    })

    test.each([
      ['a lyric', rest(WHOLE + LYRIC), { lyrics: ANY }],
      ['a lyric, where no note value writes its length', rest(WHOLE + LYRIC, 5), { lyrics: ANY }],
      ['an accent', rest(WHOLE + ACCENT), { markings: { accent: {} } }],
    ])('writes one that carries %s as an event of the measure', (_, body, carried) => {
      const { sequences, warnings } = read(body)

      expect(sequences).toEqual([{ content: [{ ...DOTTED_HALF, ...carried }] }])
      expect(warnings.map((w) => [w.code, w.element])).toEqual(LOSSES)
    })

    test('writes one before a grace note as an event of the measure', () => {
      const { sequences, warnings } = read(rest(WHOLE) + GRACE)

      expect(sequences).toEqual([{ content: [DOTTED_HALF, GRACE_GROUP] }])
      expect(warnings.map((w) => [w.code, w.element])).toEqual(LOSSES)
    })

    test('writes one after a grace note as an event of the measure', () => {
      const { sequences, warnings } = read(GRACE + rest(WHOLE))

      expect(sequences).toEqual([{ content: [GRACE_GROUP, DOTTED_HALF] }])
      expect(warnings.map((w) => [w.code, w.element])).toEqual(LOSSES)
    })

    // No note value writes 5/4, so the event keeps the value the rest is drawn as.
    test('keeps the drawn value and the lyric in 5/4, which no note value writes', () => {
      const { sequences, warnings } = read(rest(WHOLE + LYRIC, 6), 5)

      expect(sequences).toEqual([
        { content: [{ duration: { base: 'whole' }, rest: {}, lyrics: ANY }] },
      ])
      expect(warnings.map(({ code, element, message }) => ({ code, element, message }))).toEqual([
        {
          code: 'inconsistent:duration',
          element: 'note',
          message:
            'A <note> is written as a whole but lasts a dotted whole. The written value is the ' +
            'one converted.',
        },
      ])
    })

    test('writes a hidden one beside a grace note as a space, and reports nothing', () => {
      const { sequences, warnings } = read(GRACE + rest(WHOLE, 4, HIDDEN))

      expect(sequences).toEqual([{ content: [GRACE_GROUP, { type: 'space', duration: [3, 4] }] }])
      expect(warnings).toEqual([])
    })

    describe('where a melisma line ends', () => {
      const SUNG =
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>3</duration>' +
        '<type>half</type><dot/><lyric><text>la</text><extend type="start"/></lyric></note>'
      const END = '<lyric><extend type="stop"/></lyric>'
      const ended = (body: string, beats?: number) => {
        const { mnx, warnings } = convertValid(
          measureOf(SUNG, beats).replace(
            '</measure></part>',
            `</measure><measure number="2">${body}</measure></part>`,
          ),
        )
        const [first, second] = mnx.parts[0]!.measures.map(({ sequences }) => sequences[0]?.content)
        return { first, second, warnings }
      }

      test('writes one as an event of the measure', () => {
        const { first, second, warnings } = ended(rest(WHOLE + END))

        expect(second).toEqual([{ ...DOTTED_HALF, id: expect.any(String) as unknown }])
        const { id } = second?.[0] as { id: string }
        expect(JSON.stringify(first)).toContain(`"${id}"`)
        expect(warnings.map((w) => [w.code, w.element])).toEqual(LOSSES)
      })

      test('writes a hidden one as an event of the measure', () => {
        const { second, warnings } = ended(rest(WHOLE + END, 4, HIDDEN))

        expect(second).toEqual([{ ...DOTTED_HALF, id: expect.any(String) as unknown }])
        expect(warnings.map((w) => [w.code, w.element])).toEqual([
          ['unrepresentable:attribute', 'note'],
          ...LOSSES,
        ])
      })

      test('reports each loss of a hidden one once in 5/4', () => {
        const { second, warnings } = ended(rest(WHOLE + END, 6, HIDDEN), 5)

        expect(second).toMatchObject([{ duration: { base: 'whole' }, rest: {} }])
        expect(warnings.map((w) => [w.code, w.element])).toEqual([
          ['unrepresentable:attribute', 'note'],
          ['inconsistent:duration', 'note'],
        ])
      })

      // Neither rest is longer than the measure, so neither is cut.
      test('reports the value of one that another marked rest follows', () => {
        const { second, warnings } = ended(rest(WHOLE + END, 1) + rest(WHOLE, 2))

        expect(second).toMatchObject([
          { duration: { base: 'quarter' }, rest: {} },
          { duration: { base: 'half' }, rest: {} },
        ])
        expect(warnings.map((w) => w.code)).toEqual([
          'unrepresentable:rest-value',
          'unrepresentable:rest-value',
        ])
      })
    })

    test.each([
      ['a note after it', rest(WHOLE) + NOTE],
      ['a lyric and a note after it', rest(WHOLE + LYRIC) + NOTE],
      ['a grace note before it and a note after it', GRACE + rest(WHOLE) + NOTE],
      ['a note before it', NOTE + rest(WHOLE)],
      ['a lyric and silence before it', FORWARD + rest(WHOLE + LYRIC)],
    ])('refuses one with %s', (_, body) => {
      expect(readFailure(measureOf(body)).detail).toContain(
        'converts to 5/4 of a whole note, past the 3/4',
      )
    })
  })
})
