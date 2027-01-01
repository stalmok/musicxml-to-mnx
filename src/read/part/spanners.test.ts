// MusicXML marks a tie or a slur at both ends and leaves the connection
// implied. MNX states it once, on the note or event where it begins, as a
// reference to the one where it ends. Resolving that means holding the open
// ends until their partner turns up, which can be several measures later.

import { notesOf, readValid } from '../../../tests/support/read.js'
import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { fraction } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import { WarningCollector } from '../shared/collector.js'
import { accountsForItself, measureResidue } from './slurs.js'
import type { SlurEnd } from './slurs.js'
import { pairSpans } from '../shared/spanPairing.js'
import type { SpanEnd } from '../shared/spanPairing.js'
import { pairTouching } from './ties.js'
import type { LinedTieEnd } from './ties.js'
import type { Event, Note, TieTarget } from '../../model/score.js'
import { parseXmlRoot } from '../../xml/parse.js'

const WRITTEN = { context: {}, element: parseXmlRoot('<slur/>') }

const DIVISIONS = '<attributes><divisions>4</divisions></attributes>'

function note(step: string, body = '', voice = '1'): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>4</duration><type>quarter</type><voice>${voice}</voice>${body}</note>`
  )
}

function tied(type: string): string {
  return `<tie type="${type}"/><notations><tied type="${type}"/></notations>`
}

function slur(type: string, number = '1', placement = ''): string {
  return `<notations><slur type="${type}" number="${number}"${placement}/></notations>`
}

function measures(...bodies: string[]): string {
  const inner = bodies
    .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
    .join('')
  return `<score-partwise><part id="P1">${inner}</part></score-partwise>`
}

function read(source: string) {
  const warnings = new WarningCollector()
  const score = readValid(source, warnings)
  const events = (score.parts[0]?.measures ?? []).flatMap(
    (measure) =>
      measure.sequences[0]?.content.filter((item): item is Event => item.kind === 'event') ?? [],
  )
  return { events, notes: events.flatMap((event) => notesOf(event)), warnings: warnings.list() }
}

/** Every note of every voice, with grace groups walked into. */
function readAllVoices(source: string) {
  const warnings = new WarningCollector()
  const score = readValid(source, warnings)
  const events = (score.parts[0]?.measures ?? []).flatMap((measure) =>
    measure.sequences.flatMap((sequence) =>
      sequence.content.flatMap((item): Event[] => {
        if (item.kind === 'event') return [item]
        if (item.kind === 'grace') return [...item.content]
        return []
      }),
    ),
  )
  return { notes: events.flatMap((event) => notesOf(event)), warnings: warnings.list() }
}

describe('ties', () => {
  test('points the note where the tie starts at the note where it ends', () => {
    const { notes } = read(measures(DIVISIONS + note('C', tied('start')) + note('C', tied('stop'))))
    const [first, second] = notes as [Note, Note]

    expect(first.ties).toEqual([
      { kind: 'target', target: second.id, crossVoice: false, nextNote: true },
    ])
    expect(second.ties).toEqual([])
  })

  test('carries a tie across a barline', () => {
    const { notes } = read(measures(DIVISIONS + note('C', tied('start')), note('C', tied('stop'))))
    const [first, second] = notes as [Note, Note]

    expect(first.ties).toEqual([
      { kind: 'target', target: second.id, crossVoice: false, nextNote: true },
    ])
  })

  // Ties are matched on pitch across the part, so one may end in a different
  // voice from the one it started in. MNX says so on the tie; without the
  // mark, a consumer reads the target as the same voice's next note.
  test('marks a tie whose two ends are in different voices', () => {
    const { notes } = read(
      measures(DIVISIONS + note('C', tied('start')), note('C', tied('stop'), '2')),
    )
    const [first, second] = notes as [Note, Note]

    expect(first.ties).toEqual([{ kind: 'target', target: second.id, crossVoice: true }])
  })

  test('does not mark a tie between measures as crossing voices', () => {
    const { notes } = read(
      measures(DIVISIONS + note('C', tied('start'), '2'), note('C', tied('stop'), '2')),
    )
    const [first, second] = notes as [Note, Note]

    expect(first.ties).toEqual([
      { kind: 'target', target: second.id, crossVoice: false, nextNote: true },
    ])
  })

  test('marks a tie from a laid-over line into a source voice named like one as crossing voices', () => {
    const laidOver =
      note('C').replace('<octave>4</octave>', '<octave>5</octave>') +
      '<backup><duration>4</duration></backup>' +
      note('E', tied('start'))
    const { notes } = readAllVoices(measures(DIVISIONS + laidOver, note('E', tied('stop'), '1.2')))
    const [, start, stop] = notes as [Note, Note, Note]

    expect(start.ties).toEqual([{ kind: 'target', target: stop.id, crossVoice: true }])
  })

  // A note stating no voice and one stating an empty voice are both the
  // unnamed voice, which is how the sequences bucket them.
  test('treats a missing voice and an empty voice as the same voice', () => {
    const unvoiced =
      '<note><pitch><step>C</step><octave>4</octave></pitch>' +
      `<duration>4</duration><type>quarter</type>${tied('start')}</note>`
    const emptyVoiced =
      '<note><pitch><step>C</step><octave>4</octave></pitch>' +
      `<duration>4</duration><type>quarter</type><voice></voice>${tied('stop')}</note>`
    const { notes } = read(measures(DIVISIONS + unvoiced, emptyVoiced))
    const [first, second] = notes as [Note, Note]

    expect(first.ties).toEqual([
      { kind: 'target', target: second.id, crossVoice: false, nextNote: true },
    ])
  })

  // A note in the middle of a chain both ends the tie before it and starts the
  // next, so it carries two <tie> elements.
  test('follows a chain of ties through the note that both ends and starts one', () => {
    const middle = `<tie type="stop"/><tie type="start"/>`
    const { notes } = read(
      measures(DIVISIONS + note('C', tied('start')) + note('C', middle) + note('C', tied('stop'))),
    )
    const [first, second, third] = notes as [Note, Note, Note]

    expect(first.ties).toEqual([
      { kind: 'target', target: second.id, crossVoice: false, nextNote: true },
    ])
    expect(second.ties).toEqual([
      { kind: 'target', target: third.id, crossVoice: false, nextNote: true },
    ])
    expect(third.ties).toEqual([])
  })

  // A tie can end on the same sounding pitch spelled differently: G sharp
  // tied to A flat. The tie joins the sound, so the spelling does not part
  // the two ends.
  test('ties across an enharmonic respelling of the same sounding pitch', () => {
    const sharp =
      '<note><pitch><step>G</step><alter>1</alter><octave>4</octave></pitch>' +
      `<duration>4</duration><type>quarter</type><voice>1</voice>${tied('start')}</note>`
    const flat =
      '<note><pitch><step>A</step><alter>-1</alter><octave>4</octave></pitch>' +
      `<duration>4</duration><type>quarter</type><voice>1</voice>${tied('stop')}</note>`
    const { notes, warnings } = read(measures(DIVISIONS + sharp + flat))
    const [first, second] = notes as [Note, Note]

    expect(first.ties).toEqual([
      { kind: 'target', target: second.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })

  // B sharp 3 and C 4 are one sounding pitch whose spellings sit either side
  // of the octave boundary.
  test('ties across the octave boundary a respelling moves over', () => {
    const bSharp =
      '<note><pitch><step>B</step><alter>1</alter><octave>3</octave></pitch>' +
      `<duration>4</duration><type>quarter</type><voice>1</voice>${tied('start')}</note>`
    const cNatural =
      '<note><pitch><step>C</step><octave>4</octave></pitch>' +
      `<duration>4</duration><type>quarter</type><voice>1</voice>${tied('stop')}</note>`
    const { notes, warnings } = read(measures(DIVISIONS + bSharp + cNatural))
    const [first, second] = notes as [Note, Note]

    expect(first.ties).toEqual([
      { kind: 'target', target: second.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })

  // One letter two octaves apart is two different sounds. Sources write such a
  // stray pair in error. Both ends are reported.
  test('keeps two octaves of one letter apart', () => {
    const low =
      '<note><pitch><step>C</step><octave>4</octave></pitch>' +
      `<duration>4</duration><type>quarter</type><voice>1</voice>${tied('start')}</note>`
    const high =
      '<note><pitch><step>C</step><octave>5</octave></pitch>' +
      `<duration>4</duration><type>quarter</type><voice>1</voice>${tied('stop')}</note>`
    const { notes, warnings } = read(measures(DIVISIONS + low + high))

    expect(notes.every((n) => n.ties.length === 0)).toBe(true)
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner', 'unclosed:spanner'])
  })

  test('ties the note of the same pitch, not merely the next one', () => {
    const { notes } = read(
      measures(DIVISIONS + note('C', tied('start')) + note('G') + note('C', tied('stop'))),
    )
    const [first, , third] = notes as [Note, Note, Note]

    expect(first.ties).toEqual([{ kind: 'target', target: third.id, crossVoice: false }])
  })

  test('reports a tie the source never ends', () => {
    const { warnings, notes } = read(measures(DIVISIONS + note('C', tied('start')) + note('G')))

    expect(warnings.map((w) => w.code)).toContain('unclosed:spanner')
    expect(notes[0]?.ties).toEqual([])
  })

  test('reports a tie that ends without having started', () => {
    const { warnings } = read(measures(DIVISIONS + note('C', tied('stop'))))

    expect(warnings.map((w) => w.code)).toContain('unclosed:spanner')
  })

  // A measure holding two voices is written one voice at a time with a
  // <backup> between them, so a stop belonging to the first voice can be
  // written before the start belonging to the second even though the music
  // has it the other way round.
  test('joins a tie whose stop is written before its start', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          '<note><rest/><duration>8</duration><type>half</type><voice>1</voice></note>' +
          note('A', tied('stop')) +
          '<backup><duration>12</duration></backup>' +
          `<note><pitch><step>A</step><octave>4</octave></pitch>` +
          `<duration>8</duration><type>half</type><voice>2</voice>${tied('start')}</note>`,
      ),
    )
    const stopped = notes.find((n) => n.ties.length === 0)
    const started = notes.find((n) => n.ties.length > 0)

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(warnings).toEqual([])
  })

  // A tie joins a note to the next sounding of its pitch, and a note never
  // crosses a barline, so both ends of a real tie sit in one measure or in
  // adjacent ones. A stop further away than that belongs to nothing.
  test('reports a far-off stop rather than tying it to a stale start', () => {
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + note('A', tied('start')), note('G'), note('A', tied('stop'), '2')),
    )

    expect(notes.every((n) => n.ties.length === 0)).toBe(true)
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner', 'unclosed:spanner'])
  })

  // The one-measure reach is measured between the two ends, not from the
  // start of the part, so a tie crossing voices holds as well in the fourth
  // measure as in the first.
  test('joins a tie crossing voices late in the part', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + note('G'),
        note('G'),
        note('G'),
        note('A', tied('start')) +
          '<backup><duration>4</duration></backup>' +
          note('A', tied('stop'), '2'),
      ),
    )
    const started = notes.find((n) => n.ties.length > 0)

    expect(started?.ties).toEqual([
      { kind: 'target', target: notes[notes.length - 1]?.id, crossVoice: true },
    ])
    expect(warnings).toEqual([])
  })

  // A same-voice stop is the source's own pairing and holds at any
  // distance. Scores tie a note to the next sounding of its pitch measures
  // away, across rests.
  test('keeps a tie its own voice states across an intervening measure of rest', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + note('A', tied('start')),
        '<note><rest/><duration>4</duration><voice>1</voice></note>',
        note('A', tied('stop')),
      ),
    )
    const started = notes.find((n) => n.ties.length > 0)
    const stopped = notes[notes.length - 1]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: false }])
    expect(warnings).toEqual([])
  })

  // A tie joins a note to the next note its voice sounds. A start its voice
  // has sounded past is stray, and a stop after it belongs elsewhere.
  test('does not join a same-voice start that other notes of the voice sound after', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + note('C', tied('start')),
        note('E'),
        note('E') + '<backup><duration>4</duration></backup>' + note('C', tied('start'), '2'),
        note('C', tied('stop')),
      ),
    )
    const [stray, , , crossing, stopped] = notes as [Note, Note, Note, Note, Note]

    expect(stray.ties).toEqual([])
    expect(crossing.ties).toEqual([{ kind: 'target', target: stopped.id, crossVoice: true }])
    expect(warnings.map((w) => [w.code, w.context.measure])).toEqual([['unclosed:spanner', 1]])
  })

  // Two lines laid over each other in one <voice> are two MNX sequences, so
  // a tie from one line into the other crosses voices although the source
  // names one voice for both. The higher line carries the chord's line on.
  test('marks a tie into a line laid over its own voice as crossing voices', () => {
    const chordC =
      '<note><chord/><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
      `<type>quarter</type><voice>1</voice>${tied('start')}</note>`
    const { notes } = readAllVoices(
      measures(
        DIVISIONS + note('E', tied('start')) + chordC,
        note('E', tied('stop')) +
          '<backup><duration>4</duration></backup>' +
          note('C', tied('stop')),
      ),
    )
    const started = notes.find((n) => n.pitch.step === 'C')
    const stopped = notes.filter((n) => n.pitch.step === 'C').at(-1)

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
  })

  test('marks a tie out of a line laid over its own voice as crossing voices', () => {
    const { notes } = readAllVoices(
      measures(
        DIVISIONS +
          note('G') +
          '<backup><duration>4</duration></backup>' +
          note('E', tied('start')),
        note('E', tied('stop')),
      ),
    )
    const [, started, stopped] = notes as [Note, Note, Note]

    expect(started.ties).toEqual([{ kind: 'target', target: stopped.id, crossVoice: true }])
  })

  test('keeps a tie into a note inside a tuplet of its own voice as one voice', () => {
    const triplet = (body: string): string =>
      '<note><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration>' +
      '<voice>1</voice><type>eighth</type>' +
      `<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>${body}</note>`
    const score = readValid(
      measures(
        '<attributes><divisions>6</divisions></attributes>' +
          '<note><pitch><step>E</step><octave>4</octave></pitch><duration>6</duration>' +
          `<voice>1</voice><type>quarter</type>${tied('start')}</note>`,
        triplet(tied('stop')) + triplet('') + triplet(''),
      ),
    )
    const [first, second] = score.parts[0]?.measures ?? []
    const started = first?.sequences[0]?.content[0] as Event
    const tuplet = second?.sequences[0]?.content[0]
    const stopped = tuplet?.kind === 'tuplet' ? (tuplet.content[0] as Event) : undefined

    expect(notesOf(started)[0]?.ties).toEqual([
      {
        kind: 'target',
        target: stopped && notesOf(stopped)[0]?.id,
        crossVoice: false,
        nextNote: true,
      },
    ])
  })

  // The line a tie carries on keeps the voice's name, whichever of two
  // laid-over lines it is and whichever the source writes first.
  test('keeps a tie into the higher of two laid-over lines as one voice', () => {
    const { notes } = readAllVoices(
      measures(
        DIVISIONS + note('E', tied('start')),
        note('E', tied('stop')) + '<backup><duration>4</duration></backup>' + note('C'),
      ),
    )
    const [started, stopped] = notes as [Note, Note, Note]

    expect(started.ties).toEqual([
      { kind: 'target', target: stopped.id, crossVoice: false, nextNote: true },
    ])
  })

  test('keeps a tie into the lower of two laid-over lines as one voice', () => {
    const { notes } = readAllVoices(
      measures(
        DIVISIONS + note('E', tied('start')),
        note('E', tied('stop')) + '<backup><duration>4</duration></backup>' + note('G'),
      ),
    )
    const [started, stopped] = notes as [Note, Note, Note]

    expect(started.ties).toEqual([
      { kind: 'target', target: stopped.id, crossVoice: false, nextNote: true },
    ])
  })

  const high = note('C').replace('<octave>4</octave>', '<octave>5</octave>')
  const over = (body: string, low = high): string =>
    low + '<backup><duration>4</duration></backup>' + body
  const rest = '<note><rest/><duration>4</duration><type>quarter</type><voice>1</voice></note>'

  // Where no rest of its line stands between the two notes.
  const NEXT = { nextNote: true }

  const graceE = (body: string): string =>
    '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
    `<type>eighth</type><voice>1</voice>${body}</note>`

  test.each([
    ['across rests of more than one measure', {}, [over(rest)]],
    ['across a measure that leaves the voice out', NEXT, [note('G', '', '2')]],
    ['across a measure of rests in one line', NEXT, [rest]],
    ['after its pitch sounds in an earlier measure', {}, [over(rest)], [note('E')]],
    [
      'while another voice sounds its pitch',
      {},
      [over(rest) + '<backup><duration>4</duration></backup>' + note('E', '', '2')],
    ],
  ])('joins a tie within a laid-over line %s', (_, next, between, before: string[] = []) => {
    const { notes, warnings } = readAllVoices(
      measures(
        ...[
          ...before,
          over(note('E', tied('start'))),
          ...between,
          over(note('E', tied('stop'))),
        ].map((body, index) => (index === 0 ? DIVISIONS + body : body)),
      ),
    )
    const tying = notes.filter((n) => n.ties.length > 0)
    const stopped = notes.filter((n) => n.pitch.step === 'E').at(-1)

    expect(tying.map((n) => n.ties)).toEqual([
      [{ kind: 'target', target: stopped?.id, crossVoice: false, ...next }],
    ])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  // A measure that writes the voice in one line names that line after the
  // voice, and the one line may be sounding the start's line.
  test.each([
    ['the higher line', high, '1'],
    ['another pitch', note('D'), '1'],
    ['another pitch, in a voice the source leaves unnamed', note('D'), ''],
  ])(
    'does not join a tie within a laid-over line across a measure that sounds one line on %s',
    (_, between, voice) => {
      const source = measures(
        DIVISIONS + over(note('E', tied('start'))),
        between,
        over(note('E', tied('stop'))),
      ).replaceAll('<voice>1</voice>', voice && `<voice>${voice}</voice>`)
      const { notes, warnings } = readAllVoices(source)

      expect(notes.filter((n) => n.ties.length > 0)).toEqual([])
      expect(warnings.filter((w) => w.code === 'unclosed:spanner')).toHaveLength(2)
    },
  )

  // The measure between writes the voice in two lines, so neither one says which staff
  // the voice is on.
  test('leaves a tie open across a measure that writes other lines of its voice', () => {
    const line = (step: string, type: string) =>
      note(step, tied(type)).replace('</voice>', '</voice><staff>1</staff>')
    const BACK = '<backup><duration>4</duration></backup>'
    const { warnings } = read(
      measures(
        '<attributes><divisions>4</divisions><staves>2</staves></attributes>' +
          [line('G', 'start'), line('E', 'start'), line('C', 'start')].join(BACK),
        [line('E', 'stop'), line('C', 'stop')].join(BACK),
        line('G', 'stop'),
      ),
    )

    expect(warnings.filter(({ code }) => code === 'unclosed:spanner')).toHaveLength(2)
  })

  // A voice written on two staves lays its line on one over its line on the
  // other. The one line on a staff neither end is on is not the tie's.
  test.each([
    ['joins', 'on a staff neither end is on', '<staff>1</staff>', '<staff>2</staff>', 1, 0],
    ['does not join', "on the start's staff", '<staff>2</staff>', '<staff>1</staff>', 0, 2],
    ['does not join', "on the stop's staff", '<staff>1</staff>', '<staff>1</staff>', 0, 2],
    ['joins', 'that names no staff, which is the first', '', '<staff>2</staff>', 1, 0],
  ])(
    '%s a tie within a laid-over line of two staves across a measure that sounds one line %s',
    (_, _where, between, stopStaff, ties, unclosed) => {
      const onStaff = (body: string, staff: string): string =>
        body.replace('</voice>', `</voice>${staff}`)
      const twoStaves = (body: string, staff: string): string =>
        onStaff(high, '<staff>1</staff>') +
        '<backup><duration>4</duration></backup>' +
        onStaff(note('E', body).replace('<octave>4</octave>', '<octave>3</octave>'), staff)
      const { notes, warnings } = readAllVoices(
        measures(
          '<attributes><divisions>4</divisions><staves>2</staves></attributes>' +
            twoStaves(tied('start'), '<staff>2</staff>'),
          onStaff(note('D'), between),
          twoStaves(tied('stop'), stopStaff),
        ),
      )

      expect(notes.filter((n) => n.ties.length > 0)).toHaveLength(ties)
      expect(warnings.filter((w) => w.code === 'unclosed:spanner')).toHaveLength(unclosed)
    },
  )

  test('leaves a stop within a laid-over line to the touching start of another voice', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + over(note('E', tied('start'))),
        note('D') + '<backup><duration>4</duration></backup>' + note('E', tied('start'), '2'),
        over(note('E', tied('stop'))),
      ),
    )
    const [, unclosed, , touching, , stopped] = notes as Note[]

    expect(unclosed?.ties).toEqual([])
    expect(touching?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(
      warnings.filter((w) => w.code === 'unclosed:spanner').map((w) => w.context.measure),
    ).toEqual([1])
  })

  test('joins a tie within a laid-over line after its pitch sounds earlier in the start measure', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          high +
          high +
          '<backup><duration>8</duration></backup>' +
          note('E') +
          note('E', tied('start')),
        over(rest),
        over(note('E', tied('stop'))),
      ),
    )
    const [, , , started, , , stopped] = notes as Note[]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: false }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test('joins a tie within a laid-over line into a grace note', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + over(note('E', tied('start'))),
        over(rest),
        over(graceE(tied('stop')) + note('D')),
      ),
    )
    const [, started, , , stopped] = notes as Note[]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: false }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test("joins a tie out of a laid-over line into its voice's next note across a measure of rests", () => {
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + over(note('E', tied('start'))), rest, note('E', tied('stop'))),
    )
    const [, started, stopped] = notes as Note[]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  // A line's name says which line it carries on only where a beam or a tie
  // shows it, so a tie within one line does not reach across its pitch
  // sounded anywhere in its voice.
  test.each([
    ['a measure that sounds one line', note('E'), over(note('E', tied('stop')))],
    ['a line of rests', over(rest, note('E')), over(note('E', tied('stop')))],
    [
      'a chord',
      note('C') + note('E').replace('<note>', '<note><chord/>'),
      over(note('E', tied('stop'))),
    ],
    ['a grace note before the stop', over(rest), graceE('') + over(note('E', tied('stop')))],
    [
      'the stop measure',
      over(rest),
      note('E') + high + '<backup><duration>8</duration></backup>' + rest + note('E', tied('stop')),
    ],
  ])('does not join a tie within a laid-over line across its pitch in %s', (_, second, third) => {
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + over(note('E', tied('start'))), second, third),
    )
    const [, started] = notes as [Note, Note]

    expect(started.ties).toEqual([])
    expect(warnings.filter((w) => w.code === 'unclosed:spanner')).toHaveLength(2)
  })

  // Where the lines cross, the line a tie carries on keeps its name across the
  // barline: the lower line's E is the higher line where the tie ends.
  const under = (body: string, low: string, length = 4): string =>
    `${body}<backup><duration>${String(length)}</duration></backup>${low}`
  const lowC = note('C').replace('<octave>4</octave>', '<octave>3</octave>')
  const stopAbove = under(note('E', tied('stop')), lowC)

  test.each([
    [
      'across rests, both ends written first',
      {},
      under(note('E', tied('start')), high),
      under(rest, rest),
      stopAbove,
    ],
    [
      'across rests, both ends written second',
      {},
      over(note('E', tied('start'))),
      under(rest, rest),
      over(note('E', tied('stop')), lowC),
    ],
    [
      'across a measure the other line sounds',
      {},
      over(note('E', tied('start'))),
      over(rest),
      stopAbove,
    ],
    [
      'across a measure that leaves the voice out',
      NEXT,
      under(note('E', tied('start')), high),
      note('G', '', '2'),
      stopAbove,
    ],
    [
      'from a measure that sounds one line',
      {},
      note('E', tied('start')),
      rest,
      over(note('E', tied('stop'))),
    ],
  ])(
    'keeps a tie within a laid-over line that crosses the other %s',
    (_, next, first, second, third) => {
      const { notes, warnings } = readAllVoices(measures(DIVISIONS + first, second, third))
      const started = notes.find((n) => n.ties.length > 0)
      const stopped = notes.filter((n) => n.pitch.step === 'E').at(-1)

      expect(started?.ties).toEqual([
        { kind: 'target', target: stopped?.id, crossVoice: false, ...next },
      ])
      expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
    },
  )

  test('keeps a tie within a laid-over line that crosses the other in a voice the source leaves unnamed', () => {
    const source = measures(
      DIVISIONS + under(note('E', tied('start')), high),
      under(rest, rest),
      stopAbove,
    ).replaceAll('<voice>1</voice>', '')
    const { notes, warnings } = readAllVoices(source)
    const started = notes.find((n) => n.ties.length > 0)
    const stopped = notes.filter((n) => n.pitch.step === 'E').at(-1)

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: false }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  // The fallback reaches across the lines of one measure.
  test('joins a tie into another laid-over line of its own measure by the fallback', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          '<forward><duration>12</duration></forward>' +
          note('E', tied('stop')) +
          '<backup><duration>16</duration></backup>' +
          note('G') +
          note('E', tied('start')),
      ),
    )
    const [stopped, , started] = notes as Note[]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  // Two lines of one measure sound at once, so neither runs on into the other.
  // The stop takes the start of another voice that touches it.
  test('does not hold a stop for a laid-over line of another name in its own measure', () => {
    const forward = (length: number): string =>
      `<forward><duration>${String(length)}</duration></forward>`
    const { notes } = readAllVoices(
      measures(
        DIVISIONS +
          forward(12) +
          note('E', tied('stop')) +
          '<backup><duration>16</duration></backup>' +
          note('G') +
          note('E', tied('start')) +
          '<backup><duration>8</duration></backup>' +
          forward(8) +
          note('E', tied('start'), '2'),
      ),
    )
    const [stopped, , laidOver, other] = notes as Note[]

    expect(laidOver?.ties).toEqual([])
    expect(other?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
  })

  test.each([
    [
      'past a note after the start in its line',
      under(high + high, note('E', tied('start')) + note('D'), 8),
      over(rest),
      under(note('E', tied('stop')), lowC),
    ],
    [
      'past a note before the stop in its line',
      over(note('E', tied('start'))),
      over(rest),
      under(note('D') + note('E', tied('stop')), lowC + lowC, 8),
    ],
    // A line that sounds no pitch keeps its written place, so the D carries
    // on the start's line.
    [
      "across a measure the start's line sounds another pitch in",
      over(note('E', tied('start'))),
      under(rest, note('D')),
      stopAbove,
    ],
    [
      'across a measure both lines sound',
      over(note('E', tied('start'))),
      over(note('D')),
      under(note('E', tied('stop')), lowC),
    ],
    // The one line may be the start's.
    ['across a measure that sounds one line', over(note('E', tied('start'))), high, stopAbove],
    [
      'into the lower line across a measure that sounds one line',
      under(note('E', tied('start')), lowC),
      high,
      over(note('E', tied('stop'))),
    ],
    [
      'by the fallback across its pitch after the start in its line',
      under(high + high, note('E', tied('start')) + note('E'), 8),
      note('E', tied('stop')),
    ],
    [
      'by the fallback across its pitch in the other line',
      under(high + note('E'), note('E', tied('start')) + note('D'), 8),
      note('E', tied('stop')),
    ],
    [
      'of its own measure by the fallback across its pitch in the stop line',
      '<forward><duration>8</duration></forward>' +
        note('E') +
        note('E', tied('stop')) +
        '<backup><duration>16</duration></backup>' +
        note('G') +
        note('E', tied('start')),
    ],
  ])('does not join a tie into the other laid-over line %s', (_, ...bodies) => {
    const { notes, warnings } = readAllVoices(
      measures(...bodies.map((body, index) => (index === 0 ? DIVISIONS + body : body))),
    )

    expect(notes.filter((n) => n.ties.length > 0)).toEqual([])
    expect(warnings.filter((w) => w.code === 'unclosed:spanner')).toHaveLength(2)
  })

  test('leaves a stop to the touching start of another voice past a measure that sounds one line', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + over(note('E', tied('start'))),
        note('D') + '<backup><duration>4</duration></backup>' + note('E', tied('start'), '2'),
        stopAbove,
      ),
    )
    const [, unclosed, , touching, stopped] = notes as Note[]

    expect(unclosed?.ties).toEqual([])
    expect(touching?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(
      warnings.filter((w) => w.code === 'unclosed:spanner').map((w) => w.context.measure),
    ).toEqual([1])
  })

  test('joins a tie from a measure that sounds one line into a laid-over line', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + over(note('E', tied('start'))),
        note('E', tied('start')),
        over(note('E', tied('stop'))),
      ),
    )
    const [, unclosed, started, , stopped] = notes as [Note, Note, Note, Note, Note]

    expect(unclosed.ties).toEqual([])
    expect(started.ties).toEqual([
      { kind: 'target', target: stopped.id, crossVoice: false, nextNote: true },
    ])
    const unclosedAt = warnings.filter((w) => w.code === 'unclosed:spanner')
    expect(unclosedAt.map((w) => w.context.measure)).toEqual([1])
  })

  test('joins ties on one pitch in two laid-over lines each within its own line', () => {
    const lines = (upper: string, lower: string): string =>
      upper + '<backup><duration>8</duration></backup>' + lower
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          lines(note('G') + note('E', tied('start')), note('C') + note('E', tied('start'))),
        lines(note('E', tied('stop')) + note('G'), note('E', tied('stop')) + note('C')),
      ),
    )
    const [, upperStart, , lowerStart, upperStop, , lowerStop] = notes as Note[]

    expect(upperStart?.ties).toEqual([
      { kind: 'target', target: upperStop?.id, crossVoice: false, nextNote: true },
    ])
    expect(lowerStart?.ties).toEqual([
      { kind: 'target', target: lowerStop?.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test('joins ties on one pitch in two laid-over lines each within its own line across rests', () => {
    const lines = (upper: string, lower: string): string =>
      upper + '<backup><duration>8</duration></backup>' + lower
    const rests = lines(rest + rest, rest + rest)
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          lines(note('G') + note('E', tied('start')), note('C') + note('E', tied('start'))),
        rests,
        lines(note('E', tied('stop')) + note('G'), note('E', tied('stop')) + note('C')),
      ),
    )
    const [, upperStart, , lowerStart, upperStop, , lowerStop] = notes as Note[]

    expect(upperStart?.ties).toEqual([{ kind: 'target', target: upperStop?.id, crossVoice: false }])
    expect(lowerStart?.ties).toEqual([{ kind: 'target', target: lowerStop?.id, crossVoice: false }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test.each([
    ['upper', 0],
    ['lower', 1],
  ])(
    'joins ties on one pitch in two laid-over lines past a grace note before the %s stop',
    (_, graced) => {
      const graceD =
        '<note><grace/><pitch><step>D</step><octave>5</octave></pitch><voice>1</voice></note>'
      const stops = [note('E', tied('stop')) + note('G'), note('E', tied('stop')) + note('C')]
      stops[graced] = graceD + (stops[graced] ?? '')
      const lines = (upper: string, lower: string): string =>
        upper + '<backup><duration>8</duration></backup>' + lower
      const { notes, warnings } = readAllVoices(
        measures(
          DIVISIONS +
            lines(note('G') + note('E', tied('start')), note('C') + note('E', tied('start'))),
          lines(stops[0] ?? '', stops[1] ?? ''),
        ),
      )
      const [upperStart, lowerStart, upperStop, lowerStop] = (notes as Note[]).filter(
        (n) => n.pitch?.step === 'E',
      )

      expect(upperStart?.ties).toEqual([
        { kind: 'target', target: upperStop?.id, crossVoice: false, ...(graced === 0 ? {} : NEXT) },
      ])
      expect(lowerStart?.ties).toEqual([
        { kind: 'target', target: lowerStop?.id, crossVoice: false, ...(graced === 1 ? {} : NEXT) },
      ])
      expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
    },
  )

  test('joins a tie in its own voice past a grace note before the stop', () => {
    const graceD =
      '<note><grace/><pitch><step>D</step><octave>5</octave></pitch><voice>1</voice></note>'
    const voices = (one: string, two: string): string =>
      one + '<backup><duration>4</duration></backup>' + two
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + voices(note('E', tied('start')), note('E', tied('start'), '2')),
        voices(graceD + note('E', tied('stop')), note('E', tied('stop'), '2')),
      ),
    )
    const [oneStart, twoStart, oneStop, twoStop] = (notes as Note[]).filter(
      (n) => n.pitch?.step === 'E',
    )

    expect(oneStart?.ties).toEqual([{ kind: 'target', target: oneStop?.id, crossVoice: false }])
    expect(twoStart?.ties).toEqual([
      { kind: 'target', target: twoStop?.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test('does not join a tie from a chord member into another member of the chord', () => {
    const chordE = (body: string): string => note('E', body).replace('<note>', '<note><chord/>')
    const { notes } = read(
      measures(
        DIVISIONS +
          note('E', tied('start')) +
          note('C') +
          chordE(tied('start')) +
          chordE(tied('stop')),
      ),
    )
    const [first, , chordStart, chordStop] = notes as Note[]

    expect(first?.ties).toEqual([
      { kind: 'target', target: chordStop?.id, crossVoice: false, nextNote: true },
    ])
    expect(chordStart?.ties).toEqual([])
  })

  // The rest keeps the first start from touching the chord, so the stop is
  // not taken before the chord's own start is weighed.
  test('does not join a tie from a chord member into another member of the chord after a rest', () => {
    const chordE = (body: string): string => note('E', body).replace('<note>', '<note><chord/>')
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('E', tied('start')) +
          '<note><rest/><duration>4</duration><voice>1</voice><type>quarter</type></note>' +
          note('C') +
          chordE(tied('start')) +
          chordE(tied('stop')),
      ),
    )
    const [first, , chordStart, chordStop] = notes as Note[]

    expect(first?.ties).toEqual([{ kind: 'target', target: chordStop?.id, crossVoice: false }])
    expect(chordStart?.ties).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  test('does not join a tie in its own voice across a grace note on its pitch', () => {
    const graceE =
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch><voice>1</voice></note>'
    const rest = '<note><rest/><duration>4</duration><type>quarter</type><voice>1</voice></note>'
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + note('E', tied('start')), rest, graceE + note('E', tied('stop'))),
    )
    const [started] = notes as Note[]

    expect(started?.ties).toEqual([])
    const unclosedAt = warnings.filter((w) => w.code === 'unclosed:spanner')
    expect(unclosedAt.map((w) => w.context.measure)).toEqual([1, 3])
  })

  test('does not join a tie in its own voice across a grace note on its pitch at the stop', () => {
    const graceE = (body = ''): string =>
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      `<voice>1</voice>${body}</note>`
    const voices = (one: string, two: string): string =>
      one + '<backup><duration>4</duration></backup>' + two
    const { notes } = readAllVoices(
      measures(
        DIVISIONS + voices(note('E', tied('start')), note('E', tied('start'), '2')),
        voices(graceE() + graceE(tied('stop')) + note('C'), note('E', tied('stop'), '2')),
      ),
    )
    const [oneStart, , , graceStop] = notes as Note[]

    expect(oneStart?.ties.map((tie) => tie.kind === 'target' && tie.target)).not.toContain(
      graceStop?.id,
    )
  })

  test('writes a tie out of a line laid over its own voice with a crossVoice target', () => {
    const { mnx } = convertValid(
      measures(
        DIVISIONS +
          note('G') +
          '<backup><duration>4</duration></backup>' +
          note('E', tied('start')),
        note('E', tied('stop')),
      ),
    )
    const [first] = mnx.parts[0]?.measures ?? []
    const laidOver = first?.sequences.find((sequence) => sequence.voice === '1.2')

    expect(laidOver?.content[0]).toMatchObject({
      notes: [{ pitch: { step: 'E' }, ties: [{ targetType: 'crossVoice' }] }],
    })
  })

  // A chord member of a grace chord sounds before the beat as the whole
  // chord does, so its tie orders like any grace note's, through the chord
  // path it is read on.
  test('joins a tie from a grace chord member into another voice', () => {
    const graceChord =
      `<note><grace/><pitch><step>C</step><octave>5</octave></pitch>` +
      `<type>eighth</type><voice>2</voice></note>` +
      `<note><grace/><chord/><pitch><step>A</step><octave>4</octave></pitch>` +
      `<type>eighth</type><voice>2</voice>${tied('start')}</note>`
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          note('A', tied('stop')) +
          '<backup><duration>4</duration></backup>' +
          graceChord +
          note('E', '', '2'),
      ),
    )
    const started = notes.find((n) => n.ties.length > 0)
    const stopped = notes.find((n) => n.pitch.step === 'A' && n.ties.length === 0)

    expect(started?.pitch).toEqual({ step: 'A', octave: 4, alter: 0 })
    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(warnings).toEqual([])
  })

  // A grace note sounds before the beat, so its tie into the beat note holds
  // whichever voice writes its end first. The other voice's stop is written
  // ahead of the grace note that starts the tie.
  test('joins a tie from a grace note into another voice at the same point', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          note('A', tied('stop')) +
          '<backup><duration>4</duration></backup>' +
          `<note><grace/><pitch><step>A</step><octave>4</octave></pitch>` +
          `<type>eighth</type><voice>2</voice>${tied('start')}</note>` +
          note('C', '', '2'),
      ),
    )
    const started = notes.find((n) => n.ties.length > 0)
    const stopped = notes.find((n) => n.pitch.step === 'A' && n.ties.length === 0)

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(warnings).toEqual([])
  })

  const lasting = (step: string, duration: number, body = ''): string =>
    note(step, body)
      .replace('<duration>4</duration>', `<duration>${String(duration)}</duration>`)
      .replace('<type>quarter</type>', `<type>${duration === 16 ? 'whole' : 'half'}</type>`)
  const backup = (duration: number): string =>
    `<backup><duration>${String(duration)}</duration></backup>`

  test.each([
    ['in the next measure', true],
    ['in the same measure', false],
  ])(
    'joins each tie on a pitch written twice in a chord to the same place in the next chord %s',
    (_, barline) => {
      const chordE = (body: string): string => note('E', body).replace('<note>', '<note><chord/>')
      const starts = note('E', tied('start')) + chordE(tied('start'))
      const stops = note('E', tied('stop')) + chordE(tied('stop'))
      const { notes, warnings } = read(
        measures(...(barline ? [DIVISIONS + starts, stops] : [DIVISIONS + starts + stops])),
      )
      const [first, second, firstStop, secondStop] = notes as [Note, Note, Note, Note]

      expect(first.ties).toEqual([
        { kind: 'target', target: firstStop.id, crossVoice: false, nextNote: true },
      ])
      expect(second.ties).toEqual([
        { kind: 'target', target: secondStop.id, crossVoice: false, nextNote: true },
      ])
      expect(warnings).toEqual([])
    },
  )

  const restOf = (duration: number): string =>
    `<note><rest/><duration>${String(duration)}</duration><voice>1</voice></note>`

  test.each([
    [
      'before the barline',
      note('E', tied('start')) + note('E') + restOf(8),
      note('E', tied('stop')) + restOf(12),
    ],
    [
      'after the barline',
      lasting('E', 16, tied('start')),
      note('E') + note('E', tied('stop')) + restOf(8),
    ],
  ])('does not join a tie across an unmarked note of its pitch %s', (_, first, second) => {
    const { notes, warnings } = read(measures(DIVISIONS + first, second))

    expect(notes.every((n) => n.ties.length === 0)).toBe(true)
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner', 'unclosed:spanner'])
  })

  test('joins a tie into another voice rather than to a start at the stop instant', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + lasting('C', 8, tied('start')),
        note('C', tied('start')) +
          note('C', tied('stop')) +
          backup(8) +
          lasting('C', 8, tied('stop')).replace('<voice>1</voice>', '<voice>2</voice>'),
      ),
    )
    const [first, held, second, other] = notes as Note[]

    expect(first?.ties).toEqual([{ kind: 'target', target: other?.id, crossVoice: true }])
    expect(held?.ties).toEqual([
      { kind: 'target', target: second?.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })

  test('ties into its own voice where another voice also stops the pitch', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + note('E', tied('start'), '2'),
        note('E', tied('stop')) + backup(4) + note('E', tied('stop'), '2'),
      ),
    )
    const [started, otherStop, ownStop] = notes as Note[]

    expect(started?.ties).toEqual([
      { kind: 'target', target: ownStop?.id, crossVoice: false, nextNote: true },
    ])
    expect(otherStop?.ties).toEqual([])
    expect(warnings.map((w) => [w.code, w.context.measure])).toEqual([['unclosed:spanner', 2]])
  })

  test('keeps a tie past a rest in its line where the other laid-over line sounds its pitch', () => {
    const c5 = (body = ''): string =>
      note('C', body).replace('<octave>4</octave>', '<octave>5</octave>')
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          c5(tied('start')) +
          restOf(4) +
          lasting('C', 8, tied('stop')).replace('<octave>4</octave>', '<octave>5</octave>') +
          backup(16) +
          note('A') +
          c5() +
          lasting('F', 8),
      ),
    )
    const [started, stopped] = notes as Note[]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: false }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test('keeps the ties of two voices past rests in their own voices where they touch across', () => {
    const inTwo = (body: string): string => body.replaceAll('<voice>1</voice>', '<voice>2</voice>')
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          lasting('C', 8, tied('start')) +
          restOf(4) +
          note('C', tied('stop')) +
          backup(16) +
          inTwo(note('C', tied('start')) + restOf(4) + lasting('C', 8, tied('stop'))),
      ),
    )
    const [oneStart, oneStop, twoStart, twoStop] = notes as Note[]

    expect(oneStart?.ties).toEqual([{ kind: 'target', target: oneStop?.id, crossVoice: false }])
    expect(twoStart?.ties).toEqual([{ kind: 'target', target: twoStop?.id, crossVoice: false }])
    expect(warnings).toEqual([])
  })

  test('leaves a stop to its own voice past rests before a later start of another voice', () => {
    const inTwo = (body: string): string => body.replaceAll('<voice>1</voice>', '<voice>2</voice>')
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          note('C', tied('start')) +
          restOf(8) +
          note('C', tied('stop')) +
          backup(16) +
          inTwo(restOf(4) + lasting('C', 8, tied('start')) + restOf(4)),
      ),
    )
    const [oneStart, oneStop, twoStart] = notes as Note[]

    expect(oneStart?.ties).toEqual([{ kind: 'target', target: oneStop?.id, crossVoice: false }])
    expect(twoStart?.ties).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  test('joins a tie into another voice across the barline past a rest', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + note('E', tied('start')) + restOf(4),
        note('E', tied('stop'), '2') + restOf(4).replace('<voice>1</voice>', '<voice>2</voice>'),
      ),
    )
    const [started, stopped] = notes as Note[]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(warnings).toEqual([])
  })

  test('does not join a tie to a stop that begins with its start', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          lasting('G', 8) +
          lasting('E', 8, tied('start')) +
          backup(16) +
          lasting('C', 16),
        lasting('E', 16, tied('start')) +
          backup(16) +
          lasting('E', 8, tied('stop')) +
          lasting('C', 8),
        lasting('E', 16, tied('stop')),
      ),
    )
    const [, earlier, , upper, lower, , last] = notes as Note[]

    expect(earlier?.ties).toEqual([
      { kind: 'target', target: lower?.id, crossVoice: false, nextNote: true },
    ])
    expect(upper?.ties).toEqual([{ kind: 'target', target: last?.id, crossVoice: true }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test('joins a tie from a grace note into the note it ornaments, not into itself', () => {
    const graceE =
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      `<type>eighth</type><voice>1</voice><tie type="stop"/>${tied('start')}</note>`
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + graceE + note('E', tied('stop'))),
    )
    const [grace, ornamented] = notes as [Note, Note]

    expect(grace.ties).toEqual([
      { kind: 'target', target: ornamented.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  test('joins a tie from a grace chord member into the note it ornaments, not into itself', () => {
    const graceChord =
      '<note><grace/><pitch><step>C</step><octave>4</octave></pitch>' +
      '<type>eighth</type><voice>1</voice></note>' +
      '<note><grace/><chord/><pitch><step>E</step><octave>4</octave></pitch>' +
      `<type>eighth</type><voice>1</voice><tie type="stop"/>${tied('start')}</note>`
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + graceChord + note('E', tied('stop'))),
    )
    const [, member, ornamented] = notes as [Note, Note, Note]

    expect(member.ties).toEqual([
      { kind: 'target', target: ornamented.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings.map((w) => [w.code, w.context.measure])).toEqual([['unclosed:spanner', 1]])
  })

  test('joins a tie from a grace note into the beat note of another voice, not a start at the beat', () => {
    const graceA =
      '<note><grace/><pitch><step>A</step><octave>4</octave></pitch>' +
      `<type>eighth</type><voice>2</voice>${tied('start')}</note>`
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          note('A', tied('start'), '3') +
          backup(4) +
          note('A', tied('stop')) +
          backup(4) +
          graceA +
          note('C', '', '2'),
      ),
    )
    const [atBeat, stopped, grace] = notes as Note[]

    expect(grace?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(atBeat?.ties).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  // Grace notes of two voices at one point sound in no order the source
  // states, so the document's order decides.
  test('does not join a tie from a grace note into a grace note of another voice written before it', () => {
    const grace = (voice: string, body: string): string =>
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      `<type>eighth</type><voice>${voice}</voice>${body}</note>`
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          grace('1', tied('stop')) +
          note('C') +
          backup(4) +
          grace('2', tied('start')) +
          note('D', '', '2'),
      ),
    )

    expect(notes.every((n) => n.ties.length === 0)).toBe(true)
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner', 'unclosed:spanner'])
  })

  test('does not join a tie from a grace note past the note it ornaments on its pitch', () => {
    const graceE =
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      `<type>eighth</type><voice>1</voice>${tied('start')}</note>`
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + graceE + note('E') + note('E', tied('stop'))),
    )

    expect(notes.every((n) => n.ties.length === 0)).toBe(true)
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner', 'unclosed:spanner'])
  })

  test('joins a tie into a grace note of another voice from the note that reaches it', () => {
    const graceE =
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      `<type>eighth</type><voice>2</voice>${tied('stop')}</note>`
    const inThree = (body: string): string =>
      body.replaceAll('<voice>1</voice>', '<voice>3</voice>')
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          lasting('E', 16, tied('start')) +
          backup(16) +
          inThree(restOf(4) + note('E', tied('start')) + restOf(8)),
        lasting('C', 16) + backup(16) + graceE + note('C', '', '2'),
      ),
    )
    const [reaching, early, , grace] = notes as Note[]

    expect(reaching?.ties).toEqual([{ kind: 'target', target: grace?.id, crossVoice: true }])
    expect(early?.ties).toEqual([])
    expect(warnings.map((w) => [w.code, w.context.measure])).toEqual([['unclosed:spanner', 1]])
  })

  test('joins a tie into a note past a rest after a grace note on its pitch', () => {
    const inVoice = (voice: string, body: string): string =>
      body.replaceAll('<voice>1</voice>', `<voice>${voice}</voice>`)
    const graceE =
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      '<type>eighth</type><voice>2</voice></note>'
    const sixteenthE =
      '<note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration>' +
      `<type>16th</type><voice>3</voice>${tied('start')}</note>`
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          note('E', tied('start')) +
          restOf(4) +
          backup(8) +
          graceE +
          inVoice('2', restOf(4) + note('E', tied('stop'))) +
          backup(8) +
          inVoice('3', restOf(2)) +
          sixteenthE +
          inVoice('3', restOf(1) + restOf(4)),
      ),
    )
    const [started, , stopped, early] = notes as Note[]

    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: true }])
    expect(early?.ties).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  test('joins a tie from a grace note into the note it ornaments', () => {
    const graceE =
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      `<type>eighth</type><voice>1</voice>${tied('start')}</note>`
    const { notes, warnings } = readAllVoices(
      measures(DIVISIONS + graceE + note('E', tied('stop'))),
    )
    const [grace, ornamented] = notes as [Note, Note]

    expect(grace.ties).toEqual([
      { kind: 'target', target: ornamented.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })

  test('keeps a tie in its laid-over line where the other line sounds a grace note on its pitch', () => {
    const graceE =
      '<note><grace/><pitch><step>E</step><octave>4</octave></pitch>' +
      '<type>eighth</type><voice>1</voice></note>'
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS +
          lasting('G', 8) +
          lasting('E', 8, tied('start')) +
          backup(16) +
          lasting('C', 8) +
          lasting('E', 8, tied('start')),
        lasting('E', 16, tied('stop')) + backup(16) + graceE + lasting('E', 16, tied('stop')),
      ),
    )
    const [, upperStart, , lowerStart, upperStop] = notes as Note[]

    expect(upperStart?.ties).toEqual([
      { kind: 'target', target: upperStop?.id, crossVoice: false, nextNote: true },
    ])
    expect(lowerStart?.ties).toEqual([])
    const unclosedAt = warnings.filter((w) => w.code === 'unclosed:spanner')
    expect(unclosedAt.map((w) => w.context.measure)).toEqual([1, 2])
  })

  // The lower line sounds between the two ends, so only the upper line's own
  // events say that the stop is the next one past its grace note.
  test('joins a tie within a laid-over line across a measure of rests and past a grace note before the stop', () => {
    const c5 = (duration: number, body = ''): string =>
      lasting('C', duration, body).replace('<octave>4</octave>', '<octave>5</octave>')
    const graceD =
      '<note><grace/><pitch><step>D</step><octave>5</octave></pitch>' +
      '<type>eighth</type><voice>1</voice></note>'
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + c5(8, tied('start')) + restOf(8) + backup(16) + lasting('E', 16),
        restOf(16) + backup(16) + lasting('E', 16),
        graceD + c5(16, tied('stop')) + backup(16) + lasting('E', 16),
      ),
    )
    const [started, , , , stopped] = notes as Note[]

    expect(stopped?.pitch.step).toBe('C')
    expect(started?.ties).toEqual([{ kind: 'target', target: stopped?.id, crossVoice: false }])
    expect(warnings.map((w) => w.code)).not.toContain('unclosed:spanner')
  })

  test('does not join a tie within a laid-over line past the notes of a tuplet', () => {
    const at = (step: string, octave: number, duration: number, type: string, body = '') =>
      `<note><pitch><step>${step}</step><octave>${String(octave)}</octave></pitch>` +
      `<duration>${String(duration)}</duration><voice>1</voice><type>${type}</type>${body}</note>`
    const rest = (duration: number): string =>
      `<note><rest/><duration>${String(duration)}</duration><voice>1</voice></note>`
    const triplet = (type?: string): string =>
      at(
        'D',
        5,
        2,
        'eighth',
        '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
          '</time-modification>' +
          (type ? `<notations><tuplet type="${type}"/></notations>` : ''),
      )
    const lower = backup(24) + at('E', 4, 24, 'whole')
    const { notes, warnings } = readAllVoices(
      measures(
        '<attributes><divisions>6</divisions></attributes>' +
          at('C', 5, 12, 'half', tied('start')) +
          rest(12) +
          lower,
        rest(24) + lower,
        triplet('start') +
          triplet() +
          triplet('stop') +
          at('C', 5, 18, 'half', '<dot/>' + tied('stop')) +
          lower,
      ),
    )
    const started = notes[0]

    expect(started?.ties).toEqual([])
    const unclosedAt = warnings.filter((w) => w.code === 'unclosed:spanner')
    expect(unclosedAt.map((w) => w.context.measure)).toEqual([1, 3])
  })
})

// <tie> is the sound of a tie and <tied> is the notation, so a note that is
// not sounded, such as a cue, states the tie in <tied> alone.
describe('a tie stated only as <tied>', () => {
  const tiedOnly = (type: string) => `<notations><tied type="${type}"/></notations>`

  test('points the note where it starts at the note where it ends', () => {
    const { notes } = read(
      measures(DIVISIONS + note('C', tiedOnly('start')) + note('C', tiedOnly('stop'))),
    )
    const [first, second] = notes

    expect(first?.ties).toEqual([
      { kind: 'target', target: second?.id, crossVoice: false, nextNote: true },
    ])
    expect(second?.ties).toEqual([])
  })

  test('names <tied> where an edge of its own finds no other', () => {
    const { warnings } = read(
      measures(DIVISIONS + note('C', tiedOnly('start')) + note('D', tiedOnly('stop'))),
    )

    expect(warnings.map((w) => [w.code, w.element])).toEqual([
      ['unclosed:spanner', 'tied'],
      ['unclosed:spanner', 'tied'],
    ])
  })

  // MusicXML writes the middle of a chain as one "continue", where <tie>
  // writes a stop and a start.
  test('follows a chain through a note that continues it', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note('C', tiedOnly('start')) +
          note('C', tiedOnly('continue')) +
          note('C', tiedOnly('stop')),
      ),
    )
    const [first, second, third] = notes

    expect(first?.ties).toEqual([
      { kind: 'target', target: second?.id, crossVoice: false, nextNote: true },
    ])
    expect(second?.ties).toEqual([
      { kind: 'target', target: third?.id, crossVoice: false, nextNote: true },
    ])
    expect(third?.ties).toEqual([])
  })

  // The start says where the tie begins. A "continue" beside it can also end a
  // tie from the note before, and says nothing more where there is none.
  test.each([
    ['after the start', '<tied type="start"/><tied type="continue"/>'],
    ['before the start', '<tied type="continue"/><tied type="start"/>'],
  ])('starts one tie for a continue written %s', (_, tieds) => {
    const both = note('C', `<notations>${tieds}</notations>`)
    const first = read(measures(DIVISIONS + both + note('C', tiedOnly('stop'))))
    expect(first.notes.map((one) => one.ties.length)).toEqual([1, 0])
    expect(first.warnings).toEqual([])

    const middle = read(
      measures(DIVISIONS + note('C', tiedOnly('start')) + both + note('C', tiedOnly('stop'))),
    )
    expect(middle.notes.map((one) => one.ties.length)).toEqual([1, 1, 0])
    expect(middle.warnings).toEqual([])
  })

  test('ends one tie and starts one for a continue beside a stop', () => {
    const both = note('C', '<notations><tied type="stop"/><tied type="continue"/></notations>')
    const joined = read(
      measures(DIVISIONS + note('C', tiedOnly('start')) + both + note('C', tiedOnly('stop'))),
    )
    expect(joined.notes.map((one) => one.ties.length)).toEqual([1, 1, 0])
    expect(joined.warnings).toEqual([])

    const leadingNowhere = read(measures(DIVISIONS + note('C', tiedOnly('start')) + both))
    expect(leadingNowhere.notes.map((one) => one.ties.length)).toEqual([1, 0])
    expect(leadingNowhere.warnings.map((w) => w.message)).toEqual([
      'A tie starts on a note that nothing ties to, and is not carried over.',
    ])
  })

  test('carries the side it is drawn on, as a sounded tie does', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note('C', '<notations><tied type="start" orientation="over"/></notations>') +
          note('C', tiedOnly('stop')),
      ),
    )

    expect(notes[0]?.ties[0]?.side).toBe('up')
  })

  // Where the source states both, <tie> is what the tie is read from, so the
  // note is tied once rather than twice.
  test('does not double a tie the source also states as <tie>', () => {
    const { notes } = read(measures(DIVISIONS + note('C', tied('start')) + note('C', tied('stop'))))

    expect(notes[0]?.ties).toHaveLength(1)
  })

  // <notations> puts no order on its children, so a note in the middle of a
  // chain can state its start before its stop. Taken as written, that start
  // would be the most recent one open when the stop arrives, and the note
  // would tie to itself.
  test('ends the tie before it and then starts the next, however they are written', () => {
    const startFirst = '<notations><tied type="start"/><tied type="stop"/></notations>'
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', tiedOnly('start')) +
          note('C', startFirst) +
          note('C', tiedOnly('stop')),
      ),
    )
    const [first, second, third] = notes

    expect(first?.ties).toEqual([
      { kind: 'target', target: second?.id, crossVoice: false, nextNote: true },
    ])
    expect(second?.ties).toEqual([
      { kind: 'target', target: third?.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })

  // A "continue" starts the next tie of the chain, so the side it states is
  // that tie's, the way a start's is.
  test('carries the side a continuing edge states', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note('C', tiedOnly('start')) +
          note('C', '<notations><tied type="continue" orientation="under"/></notations>') +
          note('C', tiedOnly('stop')),
      ),
    )

    expect(notes[1]?.ties[0]?.side).toBe('down')
  })

  // <tie> is the sound of the tie, and a let-ring rings out with no ending
  // note, so it states no edge for a chain to be read from. The drawn chain
  // beside it is still the note's.
  test('reads the drawn chain beside a <tie> that states only a let-ring', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note('C', `<tie type="let-ring"/>${tiedOnly('start')}`) +
          note('C', tiedOnly('stop')),
      ),
    )

    expect(notes[0]?.ties).toContainEqual({
      kind: 'target',
      target: notes[1]?.id,
      crossVoice: false,
      nextNote: true,
    })
  })

  test('reports an edge whose type it cannot read', () => {
    const { warnings } = read(measures(DIVISIONS + note('C', tiedOnly('sideways'))))

    expect(warnings.map((w) => w.message)).toContain(
      'A <tied> of type "sideways" is not one MusicXML defines, and is not carried over.',
    )
  })
})

// A note can state one end of a tie in <tie> and the other end in <tied> alone.
// The <tied> end is read as it is on a note with no <tie>.
describe('a <tied> end beside a <tie> of the other end', () => {
  const STOP_BESIDE_START =
    '<tie type="start"/><notations><tied type="stop" orientation="under"/></notations>'
  const START_BESIDE_STOP =
    '<tie type="stop"/><notations><tied type="start" orientation="under"/></notations>'

  test.each([
    ['a stop beside a <tie> start', STOP_BESIDE_START, ['down', undefined]],
    ['a start beside a <tie> stop', START_BESIDE_STOP, [undefined, 'down']],
    [
      'a stop beside a start stated in both',
      '<tie type="start"/><notations><tied type="start"/><tied type="stop"/></notations>',
      [undefined, undefined],
    ],
    [
      'a start beside a stop stated in both',
      '<tie type="stop"/><notations><tied type="start"/><tied type="stop"/></notations>',
      [undefined, undefined],
    ],
  ])('follows a chain through %s', (_what, middle, sides) => {
    const { notes, warnings } = read(
      measures(DIVISIONS + note('C', tied('start')), note('C', middle), note('C', tied('stop'))),
    )
    const [first, second, third] = notes

    expect(notes.map((one) => one.ties)).toEqual([
      [expect.objectContaining({ kind: 'target', target: second?.id })],
      [expect.objectContaining({ kind: 'target', target: third?.id })],
      [],
    ])
    expect([first?.ties[0]?.side, second?.ties[0]?.side]).toEqual(sides)
    expect(warnings).toEqual([])
  })

  test.each([
    ['stop', STOP_BESIDE_START],
    ['start', START_BESIDE_STOP],
  ])('reports a %s that finds no other end', (type, middle) => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', type === 'start' ? tied('start') : '') +
          note('C', middle) +
          note('C', type === 'stop' ? tied('stop') : ''),
      ),
    )

    expect(notes.flatMap((one) => one.ties)).toHaveLength(1)
    expect(warnings.map((w) => [w.code, w.element, w.message])).toEqual([
      [
        'unclosed:spanner',
        'tied',
        type === 'stop'
          ? 'A tie ends on a note where none had started, and is not carried over.'
          : 'A tie starts on a note that nothing ties to, and is not carried over.',
      ],
    ])
  })

  test('joins a stop on one note of a chord to the note of its pitch', () => {
    const chordNote = (step: string, body: string) =>
      note(step, body).replace('<note>', '<note><chord/>')
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', tied('start')) +
          chordNote('E', tied('start')) +
          note('C', tied('stop')) +
          chordNote('E', STOP_BESIDE_START) +
          note('E', tied('stop')),
      ),
    )
    const [c, e, nextC, nextE, last] = notes

    expect([c, e, nextC, nextE].map((one) => one?.ties)).toEqual([
      [expect.objectContaining({ target: nextC?.id })],
      [expect.objectContaining({ target: nextE?.id, side: 'down' })],
      [],
      [expect.objectContaining({ target: last?.id })],
    ])
    expect(warnings).toEqual([])
  })

  test('joins a stop to a start of another voice across the barline', () => {
    const { notes, warnings } = readAllVoices(
      measures(
        DIVISIONS + note('C', tied('start')),
        note('C', STOP_BESIDE_START, '2') + note('C', tied('stop'), '2'),
      ),
    )
    const [first, second, third] = notes

    expect(first?.ties).toEqual([
      expect.objectContaining({ target: second?.id, crossVoice: true, side: 'down' }),
    ])
    expect(second?.ties).toEqual([
      expect.objectContaining({ target: third?.id, crossVoice: false }),
    ])
    expect(warnings).toEqual([])
  })

  test('joins a start beside a <tie> stop and a let-ring', () => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', tied('start')) +
          note(
            'C',
            '<tie type="stop"/><notations><tied type="stop"/><tied type="start"/>' +
              '<tied type="let-ring" orientation="over"/></notations>',
          ) +
          note('C', tied('stop')),
      ),
    )

    expect(notes[1]?.ties).toHaveLength(2)
    expect(notes[1]?.ties).toContainEqual({ kind: 'letRing', side: 'up' })
    expect(notes[1]?.ties).toContainEqual(
      expect.objectContaining({ kind: 'target', target: notes[2]?.id }),
    )
    expect(warnings).toEqual([])
  })

  // A "continue" is a point partway along the drawn tie. Beside a <tie> it
  // draws the ends that <tie> states, and adds none.
  test.each(['start', 'stop'])('adds no end for a continue beside a <tie> %s', (type) => {
    const middle = `<tie type="${type}"/><notations><tied type="continue"/></notations>`
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          (type === 'start'
            ? note('C', middle) + note('C', tied('stop'))
            : note('C', tied('start')) + note('C', middle)),
      ),
    )

    expect(notes.map((one) => one.ties.length)).toEqual([1, 0])
    expect(warnings).toEqual([])
  })
})

// A tie whose notes state <tie> and no <tied> sounds but is not drawn. MNX's
// tie is always drawn.
describe('a tie stated only as <tie>', () => {
  const tieOnly = (type: string) => `<tie type="${type}"/>`
  const tiedOnly = (type: string) => `<notations><tied type="${type}"/></notations>`

  test('is reported, not written, where neither note states <tied>', () => {
    const { notes, warnings } = read(
      measures(DIVISIONS + note('C', tieOnly('start')) + note('C', tieOnly('stop'))),
    )

    expect(notes.map((one) => one.ties)).toEqual([[], []])
    expect(warnings.map((w) => [w.code, w.element, w.message])).toEqual([
      [
        'unrepresentable:element',
        'tie',
        'A tie stated by <tie> with no <tied> on either note sounds but is not drawn, ' +
          'and cannot be expressed in MNX, where a tie is always drawn.',
      ],
    ])
  })

  test('is reported in the measure where it starts', () => {
    const { warnings } = read(
      measures(DIVISIONS + note('C', tieOnly('start')), note('C', tieOnly('stop'))),
    )

    expect(warnings.map((w) => w.context.measure)).toEqual([1])
  })

  test('is written where its start states <tied>', () => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS + note('C', tieOnly('start') + tiedOnly('start')) + note('C', tieOnly('stop')),
      ),
    )

    expect(notes[0]?.ties).toEqual([
      { kind: 'target', target: notes[1]?.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })

  test('is written where its stop states <tied>', () => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS + note('C', tieOnly('start')) + note('C', tieOnly('stop') + tiedOnly('stop')),
      ),
    )

    expect(notes[0]?.ties).toEqual([
      { kind: 'target', target: notes[1]?.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })

  // The middle note's <tied> stop draws the first tie of the chain. Its
  // second tie has no <tied> at either note.
  test('drops only the tie of a chain that neither of its notes draws', () => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', tied('start')) +
          note('C', tieOnly('stop') + tieOnly('start') + tiedOnly('stop')) +
          note('C', tieOnly('stop')),
      ),
    )
    const [first, second, third] = notes

    expect(first?.ties).toEqual([
      { kind: 'target', target: second?.id, crossVoice: false, nextNote: true },
    ])
    expect(second?.ties).toEqual([])
    expect(third?.ties).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:element'])
  })

  // A "continue" draws both the tie it ends and the tie it starts.
  test('is written where a <tied> continue draws it', () => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', tieOnly('start')) +
          note('C', tieOnly('stop') + tieOnly('start') + tiedOnly('continue')) +
          note('C', tieOnly('stop')),
      ),
    )
    const [first, second, third] = notes

    expect(first?.ties).toEqual([
      { kind: 'target', target: second?.id, crossVoice: false, nextNote: true },
    ])
    expect(second?.ties).toEqual([
      { kind: 'target', target: third?.id, crossVoice: false, nextNote: true },
    ])
    expect(warnings).toEqual([])
  })
})

// <tied> is the visual side of a tie. Most of it repeats <tie>, but let-ring
// and the drawn side are stated only there.
describe('let-ring and the drawn side', () => {
  test('reads a let-ring <tied> as an lv tie with no target', () => {
    const { notes, warnings } = read(
      measures(DIVISIONS + note('C', '<notations><tied type="let-ring"/></notations>')),
    )

    expect(notes[0]?.ties).toEqual([{ kind: 'letRing' }])
    // A let-ring is a type this reader has a reading for, so it is not one of
    // the types it reports.
    expect(warnings).toEqual([])
  })

  test.each([
    ['orientation="over"', 'up'],
    ['orientation="under"', 'down'],
    ['placement="above"', 'up'],
    ['orientation="under" placement="above"', 'down'],
  ])('reads the side of a let-ring tie from %s', (stated, side) => {
    const { mnx, warnings } = convertValid(
      measures(DIVISIONS + note('C', `<notations><tied type="let-ring" ${stated}/></notations>`)),
    )

    expect(JSON.stringify(mnx)).toContain(`"ties":[{"lv":true,"side":"${side}"}]`)
    expect(warnings).toEqual([])
  })

  test.each([
    ['one for each side they state', ['over', 'under'], ['up', 'down']],
    ['one where they state one side', ['under', 'under'], ['down']],
    ['one where only the second states a side', [undefined, 'over'], ['up']],
    ['one where neither states a side', [undefined, undefined], [undefined]],
  ])('reads two let-ring ties on one note as %s', (_case, orientations, sides) => {
    const { mnx, warnings } = convertValid(
      measures(
        DIVISIONS +
          note(
            'C',
            `<notations>${orientations
              .map(
                (side) =>
                  `<tied type="let-ring"${side === undefined ? '' : ` orientation="${side}"`}/>`,
              )
              .join('')}</notations>`,
          ),
      ),
    )
    const [event] = mnx.parts[0]?.measures[0]?.sequences[0]?.content ?? []

    expect(event && 'notes' in event && event.notes?.[0]?.ties).toStrictEqual(
      sides.map((side) => ({ lv: true, ...(side === undefined ? {} : { side }) })),
    )
    expect(warnings).toEqual([])
  })

  // The value is reported once, on the element that states it.
  test.each([
    ['let-ring', '<tied type="let-ring" orientation="up"/>', '', 'orientation', 'up'],
    [
      'started',
      '<tied type="start" orientation="up"/>',
      '<tied type="stop"/>',
      'orientation',
      'up',
    ],
    [
      'started',
      '<tied type="start" placement="left"/>',
      '<tied type="stop"/>',
      'placement',
      'left',
    ],
    ['stopped', '<tied type="start"/>', '<tied type="stop" orientation=""/>', 'orientation', ''],
    [
      'started and stopped',
      '<tied type="start"/>',
      '<tied type="continue" placement="OVER"/>',
      'placement',
      'OVER',
    ],
  ])(
    'reports a side of a %s tie that MusicXML does not define',
    (_case, first, second, attribute, value) => {
      const { notes, warnings } = read(
        measures(
          DIVISIONS +
            note('C', `<notations>${first}</notations>`) +
            note('C', `<notations>${second}</notations>`) +
            note('C', second.includes('continue') ? tied('stop') : ''),
        ),
      )

      expect(notes.flatMap(({ ties }) => ties.map((tie) => tie.side))).not.toContain('up')
      expect(notes[0]?.ties).toHaveLength(1)
      expect(warnings.map((w) => [w.code, w.element, w.attribute, w.message])).toEqual([
        [
          'unresolved:attribute-value',
          'tied',
          attribute,
          `A <tied> of ${attribute} "${value}" is not one MusicXML defines, and is not carried over.`,
        ],
      ])
    },
  )

  test('reports an undefined side of a tie of an undefined type too', () => {
    const { warnings } = read(
      measures(DIVISIONS + note('C', '<notations><tied type="x" orientation="up"/></notations>')),
    )

    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['unresolved:attribute-value', 'orientation'],
      ['unresolved:attribute-value', 'type'],
    ])
  })

  test.each([
    ['of an undefined type', '<tied type="x"/>', 'unresolved:attribute-value', 'type'],
    ['with no type', '<tied/>', 'missing:attribute', undefined],
  ])('reports a <tied> %s beside a <tie>', (_what, other, code, attribute) => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', `<tie type="start"/><notations><tied type="start"/>${other}</notations>`),
        note('C', tied('stop')),
      ),
    )

    expect(notes[0]?.ties).toHaveLength(1)
    expect(warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure])).toEqual([
      [code, 'tied', attribute, 1],
    ])
  })

  // A note can end one tie and ring on, or start one and ring on. Each tie
  // takes the side of its own <tied>.
  test('keeps the side of a let-ring tie apart from the side of a started tie', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note(
            'C',
            '<notations><tied type="start" orientation="over"/>' +
              '<tied type="let-ring" orientation="under"/></notations>',
          ) +
          note(
            'C',
            '<notations><tied type="stop" orientation="over"/><tied type="let-ring"/></notations>',
          ),
      ),
    )

    expect(notes[0]?.ties.map((tie) => [tie.kind, tie.side])).toEqual([
      ['letRing', 'down'],
      ['target', 'up'],
    ])
    expect(notes[1]?.ties).toStrictEqual([{ kind: 'letRing' }])
  })

  // MNX's tie states one side, on the note the tie starts from, so a note
  // whose edges state two sides gives the tie the first.
  test('takes the first side its edges state, not the last', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note(
            'C',
            '<notations><tied type="start" orientation="over"/>' +
              '<tied type="continue" orientation="under"/></notations>',
          ) +
          note('C', '<notations><tied type="stop"/></notations>'),
      ),
    )

    expect(notes[0]?.ties[0]?.side).toBe('up')
  })

  test('reads the side a tie is drawn on', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note(
            'C',
            '<tie type="start"/><notations><tied type="start" orientation="over"/></notations>',
          ) +
          note('C', tied('stop')),
      ),
    )

    expect(notes[0]?.ties[0]?.side).toBe('up')
  })

  // Orientation states the curve itself, placement only where the notation
  // sits, so where the two disagree the orientation is the side.
  test('lets the orientation of a tie outweigh its placement', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note(
            'C',
            '<tie type="start"/><notations>' +
              '<tied type="start" orientation="under" placement="above"/></notations>',
          ) +
          note('C', tied('stop')),
      ),
    )

    expect(notes[0]?.ties[0]?.side).toBe('down')
  })

  const drawnTie = (start: string, stop: string) =>
    measures(
      DIVISIONS +
        note('C', `<tie type="start"/><notations><tied type="start" ${start}/></notations>`),
      note('C', `<tie type="stop"/><notations><tied type="stop" ${stop}/></notations>`),
    )

  test.each([
    ['orientation="over"', 'up'],
    ['orientation="under"', 'down'],
    ['placement="above"', 'up'],
    ['placement="below"', 'down'],
  ])('takes the side the stop states by %s where the start states none', (stated, side) => {
    const { mnx, warnings } = convertValid(drawnTie('', stated))

    expect(JSON.stringify(mnx)).toContain(`"side":"${side}"`)
    expect(warnings).toEqual([])
  })

  // MNX's tie states one side.
  test.each([
    ['orientation="under"', 'orientation'],
    ['orientation="under" placement="above"', 'orientation'],
    ['placement="below"', 'placement'],
  ])('keeps the side of the start and reports a stop of %s', (stated, attribute) => {
    const { notes, warnings } = read(drawnTie('orientation="over"', stated))

    expect(notes[0]?.ties[0]?.side).toBe('up')
    expect(warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure])).toEqual([
      ['unrepresentable:attribute', 'tied', attribute, 2],
    ])
  })

  test('takes the side of a stop from its placement where its orientation is undefined', () => {
    const { notes, warnings } = read(
      drawnTie('orientation="over"', 'orientation="sideways" placement="below"'),
    )

    expect(notes[0]?.ties[0]?.side).toBe('up')
    expect(warnings.map((w) => [w.code, w.element, w.attribute])).toEqual([
      ['unresolved:attribute-value', 'tied', 'orientation'],
      ['unrepresentable:attribute', 'tied', 'placement'],
    ])
  })

  test.each(['', 'orientation="over"', 'placement="above"'])(
    'reports nothing where the stop states no other side: %s',
    (stated) => {
      const { notes, warnings } = read(drawnTie('orientation="over"', stated))

      expect(notes[0]?.ties[0]?.side).toBe('up')
      expect(warnings).toEqual([])
    },
  )

  const TWO_SIDES =
    'A note states two sides for one tie. MNX states one side for a tie, so the first stated is ' +
    'the one converted.'

  test.each([
    ['orientation="over"', 'orientation="under"', 'orientation'],
    ['placement="above"', 'placement="below"', 'placement'],
    ['orientation="over"', 'orientation="under" placement="above"', 'orientation'],
  ])('reports the second side of a start of %s and a continue of %s', (first, other, attribute) => {
    const { notes, warnings } = read(
      drawnTie(`${first}/><tied type="continue" ${other}`, 'orientation="over"'),
    )

    expect(notes[0]?.ties.map((tie) => tie.side)).toEqual(['up'])
    expect(
      warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure, w.message]),
    ).toEqual([['unrepresentable:attribute', 'tied', attribute, 1, TWO_SIDES]])
  })

  test('reports the second side of a stop where the start states none', () => {
    const { notes, warnings } = read(
      drawnTie('', 'orientation="over"/><tied type="continue" orientation="under"'),
    )

    expect(notes[0]?.ties.map((tie) => tie.side)).toEqual(['up'])
    expect(
      warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure, w.message]),
    ).toEqual([['unrepresentable:attribute', 'tied', 'orientation', 2, TWO_SIDES]])
  })

  test('reports only the side of a stop that the start does not state', () => {
    const { notes, warnings } = read(
      drawnTie(
        'orientation="under"',
        'orientation="over"/>\n<tied type="continue" orientation="under"',
      ),
    )

    expect(notes[0]?.ties.map((tie) => tie.side)).toEqual(['down'])
    expect(warnings.map((w) => [w.code, w.attribute, w.context.line, w.message])).toEqual([
      [
        'unrepresentable:attribute',
        'orientation',
        1,
        'A tie ends on another side than it starts on. MNX states one side for a tie, so ' +
          "the start's is the one converted.",
      ],
    ])
  })

  test.each([
    ['orientation="over"', 'orientation="over"'],
    ['orientation="over"', 'placement="above"'],
    ['orientation="over"', ''],
    ['', 'placement="above"'],
  ])('reports nothing where a start of "%s" and a continue of "%s" agree', (first, other) => {
    const { notes, warnings } = read(drawnTie(`${first}/><tied type="continue" ${other}`, ''))

    expect(notes[0]?.ties.map((tie) => tie.side)).toEqual(['up'])
    expect(warnings).toEqual([])
  })

  test('says nothing about the two sides of a tie that is not converted', () => {
    const { warnings } = read(
      measures(
        DIVISIONS +
          note(
            'C',
            '<tie type="start"/><notations><tied type="start" orientation="over"/>' +
              '<tied type="continue" orientation="under"/></notations>',
          ),
      ),
    )

    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  // A "continue" starts the next tie of a chain, and its side is that tie's.
  // Where the note starts none, the side is that of the tie it ends.
  test.each([
    ['<tie type="stop"/><tie type="start"/>', undefined, 'up'],
    ['<tie type="stop"/>', 'up', undefined],
  ])('gives the side of a <tied> continue beside %s to one tie', (ties, first, second) => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note('C', '<tie type="start"/><notations><tied type="start"/></notations>') +
          note('C', `${ties}<notations><tied type="continue" orientation="over"/></notations>`) +
          note('C', ties.includes('start') ? tied('stop') : ''),
      ),
    )

    expect([notes[0]?.ties[0]?.side, notes[1]?.ties[0]?.side]).toEqual([first, second])
  })

  // A note in the middle of a chain states both edges, each with the side of
  // its own tie.
  test('gives each tie of a chain the side of its own edge', () => {
    const { notes, warnings } = read(
      measures(
        DIVISIONS +
          note('C', '<tie type="start"/><notations><tied type="start"/></notations>') +
          note(
            'C',
            '<tie type="stop"/><tie type="start"/><notations>' +
              '<tied type="stop" orientation="under"/>' +
              '<tied type="start" orientation="over"/></notations>',
          ) +
          note('C', '<tie type="stop"/><notations><tied type="stop"/></notations>'),
      ),
    )

    expect(notes[0]?.ties[0]?.side).toBe('down')
    expect(notes[1]?.ties[0]?.side).toBe('up')
    expect(warnings).toEqual([])
  })

  test('writes let-ring and side onto schema-valid MNX', () => {
    const { mnx } = convertValid(
      measures(
        DIVISIONS +
          note(
            'C',
            '<tie type="start"/><notations><tied type="start" placement="below"/></notations>',
          ) +
          note('C', tied('stop')) +
          note('D', '<notations><tied type="let-ring"/></notations>'),
      ),
    )
    const json = JSON.stringify(mnx)

    expect(json).toContain('"lv":true')
    expect(json).toContain('"side":"down"')
  })
})

describe('slurs', () => {
  test('points the event where the slur starts at the event where it ends', () => {
    const { events } = read(
      measures(DIVISIONS + note('C', slur('start')) + note('G', slur('stop'))),
    )
    const [first, second] = events as [Event, Event]

    expect(first.slurs).toEqual([{ target: second.id, side: undefined }])
    expect(second.slurs).toEqual([])
  })

  test('carries a slur across a barline', () => {
    const { events } = read(measures(DIVISIONS + note('C', slur('start')), note('G', slur('stop'))))
    const [first, second] = events as [Event, Event]

    expect(first.slurs[0]?.target).toBe(second.id)
  })

  test('keeps two slurs apart by the number the source gives them', () => {
    const { events } = read(
      measures(
        DIVISIONS +
          note('C', slur('start', '1')) +
          note('D', slur('start', '2')) +
          note('E', slur('stop', '1')) +
          note('F', slur('stop', '2')),
      ),
    )
    const [first, second, third, fourth] = events as [Event, Event, Event, Event]

    expect(first.slurs[0]?.target).toBe(third.id)
    expect(second.slurs[0]?.target).toBe(fourth.id)
  })

  // An edge that writes no number is number 1.
  test.each([
    ['<slur type="start"/>', '<slur type="stop" number="1"/>'],
    ['<slur type="start" number="1"/>', '<slur type="stop"/>'],
  ])('joins %s to %s', (start, stop) => {
    const { events, warnings } = read(
      measures(
        DIVISIONS +
          note('C', `<notations>${start}</notations>`) +
          note('D', `<notations>${stop}</notations>`),
      ),
    )
    const [first, second] = events as [Event, Event]

    expect(first.slurs[0]?.target).toBe(second.id)
    expect(warnings).toEqual([])
  })

  // A measure holding two voices is written as one pass per voice with a
  // <backup> between them. A slur that runs from the second voice to the first
  // therefore has its stop written before its start, although the music has
  // the start first. The pairing follows the music.
  test('joins a slur whose stop is written before its start', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS +
          note('C', '', '1') +
          note('D', slur('stop'), '1') +
          '<backup><duration>8</duration></backup>' +
          note('G', slur('start'), '2') +
          note('A', '', '2'),
      ),
      warnings,
    )
    const events = (score.parts[0]?.measures[0]?.sequences ?? []).flatMap((sequence) =>
      sequence.content.filter((item): item is Event => item.kind === 'event'),
    )
    const [, stopsOn, startsOn] = events as [Event, Event, Event, Event]

    expect(startsOn.slurs).toEqual([{ target: stopsOn.id, side: undefined }])
    expect(warnings.list()).toEqual([])
  })

  // Exporters number a slur within the voice they write it in, so two voices
  // sounding at once each hold their own slur numbered 1. Paired as one
  // stream in time order, the first voice's stop would close the second
  // voice's start.
  test('keeps two voices holding one slur number apart', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS +
          note('C', slur('start'), '1') +
          note('D', slur('stop'), '1') +
          '<backup><duration>8</duration></backup>' +
          note('E', slur('start'), '2') +
          note('F', slur('stop'), '2'),
      ),
      warnings,
    )
    const voices = (score.parts[0]?.measures[0]?.sequences ?? []).map((sequence) =>
      sequence.content.filter((item): item is Event => item.kind === 'event'),
    )
    const [upper, lower] = voices as [Event[], Event[]]

    expect(upper[0]?.slurs[0]?.target).toBe(upper[1]?.id)
    expect(lower[0]?.slurs[0]?.target).toBe(lower[1]?.id)
    expect(warnings.list()).toEqual([])
  })

  // A voice keeps its own slurs where its ends account for each other, even
  // where another voice writes a stray stop nearer than the voice's own.
  test("keeps a voice's own slur over a nearer stray stop beside it", () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS +
          note('C', slur('start'), '1') +
          '<backup><duration>4</duration></backup>' +
          note('G', '', '2'),
        note('A', slur('stop'), '2'),
        note('D', slur('stop'), '1'),
      ),
      warnings,
    )
    const eventsOf = (measure: number, sequence: number) =>
      (score.parts[0]?.measures[measure]?.sequences[sequence]?.content ?? []).filter(
        (item): item is Event => item.kind === 'event',
      )

    expect(eventsOf(0, 0)[0]?.slurs[0]?.target).toBe(eventsOf(2, 0)[0]?.id)
    expect(warnings.list().map((w) => w.message)).toEqual([
      'A slur ends where none had started, and is not carried over.',
    ])
  })

  // Where a voice's ends do not account for each other, the slur runs into
  // another voice, and the stop takes the most recent start of any voice:
  // the nearest partner it can have. Kept to its own voice, this start would
  // take the stop four measures on instead of the one written beside it.
  test('joins the near partner in another voice, not the far one in its own', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS +
          note('C', slur('start'), '1') +
          '<backup><duration>4</duration></backup>' +
          note('G', slur('stop'), '2'),
        note('D', '', '1'),
        note('E', slur('start'), '1') + note('F', slur('stop'), '1'),
        note('A', slur('stop'), '1'),
      ),
      warnings,
    )
    const eventsOf = (measure: number, sequence: number) =>
      (score.parts[0]?.measures[measure]?.sequences[sequence]?.content ?? []).filter(
        (item): item is Event => item.kind === 'event',
      )

    // The start of measure one closes in the voice beside it, and measure
    // three's slur stays where the source wrote it.
    expect(eventsOf(0, 0)[0]?.slurs[0]?.target).toBe(eventsOf(0, 1)[0]?.id)
    expect(eventsOf(2, 0)[0]?.slurs[0]?.target).toBe(eventsOf(2, 0)[1]?.id)
    expect(warnings.list().map((w) => w.message)).toEqual([
      'A slur ends where none had started, and is not carried over.',
    ])
  })

  // Where both voices leave an end over, both pair across the part, and each
  // stop still takes the open start of its own voice. Taking the most recent
  // start of any voice would join the two hands.
  test('keeps two voices apart in the pass across the part', () => {
    const warnings = new WarningCollector()
    const both = (body: string) =>
      note('C', body, '1') + '<backup><duration>4</duration></backup>' + note('G', body, '2')
    const score = readValid(
      measures(
        DIVISIONS + both(slur('start')),
        both(slur('stop')),
        // A second stop in each voice, which neither voice can account for,
        // so both streams pair across the part rather than on their own.
        both(slur('stop')),
      ),
      warnings,
    )
    const eventsOf = (measure: number, sequence: number) =>
      (score.parts[0]?.measures[measure]?.sequences[sequence]?.content ?? []).filter(
        (item): item is Event => item.kind === 'event',
      )

    expect(eventsOf(0, 0)[0]?.slurs[0]?.target).toBe(eventsOf(1, 0)[0]?.id)
    expect(eventsOf(0, 1)[0]?.slurs[0]?.target).toBe(eventsOf(1, 1)[0]?.id)
    expect(warnings.list().map((w) => w.message)).toEqual([
      'A slur ends where none had started, and is not carried over.',
      'A slur ends where none had started, and is not carried over.',
    ])
  })

  // A voice's own stream can balance by coincidence. Here voice 1's number 2
  // holds one start and one stop, so counting alone says it accounts for
  // itself. But the start slurs into voice 2 in the same measure, and the
  // stop ends a slur voice 2 starts two measures later. Pairing the voice's
  // own two ends would invent a 3-measure span and drop both real slurs.
  test('does not pair two ends of one number that only balance by coincidence', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS +
          note('B', slur('start', '1') + slur('start', '2'), '1') +
          note('C', slur('stop', '1'), '1') +
          '<backup><duration>8</duration></backup>' +
          note('D', slur('start', '1'), '2') +
          note('E', slur('stop', '2') + slur('stop', '1'), '2'),
        note('F', slur('start', '2'), '2'),
        note('G', slur('stop', '2'), '1'),
      ),
      warnings,
    )
    const eventsOf = (measure: number, sequence: number) =>
      (score.parts[0]?.measures[measure]?.sequences[sequence]?.content ?? []).filter(
        (item): item is Event => item.kind === 'event',
      )
    const [b4, c5] = eventsOf(0, 0) as [Event, Event]
    const [d4, e4] = eventsOf(0, 1) as [Event, Event]
    const [f4] = eventsOf(1, 0) as [Event]
    const [g4] = eventsOf(2, 0) as [Event]

    // Number 1 is each voice's own, unaffected: B4 -> C5 and D4 -> E4.
    expect(b4.slurs.map((s) => s.target)).toEqual([c5.id, e4.id])
    expect(d4.slurs.map((s) => s.target)).toEqual([e4.id])
    // Number 2 is the two real cross-voice slurs: B4 -> E4 in the one
    // measure they share, and F4 -> G4 two measures later.
    expect(f4.slurs.map((s) => s.target)).toEqual([g4.id])
    expect(warnings.list()).toEqual([])
  })

  // A voice's own ends left over in a measure say nothing about whether its
  // slurs cross into another voice: a slur spanning two measures always leaves
  // a start over in the one and a stop over in the other, so a voice reading
  // its own leftover ends would call every such slur a crossing and hand it to
  // the pass across the part, where a stray end beside it wins.
  test('weighs another voice against a pair, not the voice the pair is in', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        // Voice 1 opens the slur; voice 2 leaves a stray stop beside it.
        DIVISIONS +
          note('C', slur('start'), '1') +
          '<backup><duration>4</duration></backup>' +
          note('G', slur('stop'), '2'),
        // Voice 1 closes it and opens another in the same measure, which is
        // what leaves it an end over at both edges.
        note('D', slur('stop'), '1') + note('E', slur('start'), '1'),
        note('F', slur('stop'), '1'),
      ),
      warnings,
    )
    const eventsOf = (measure: number, sequence: number) =>
      (score.parts[0]?.measures[measure]?.sequences[sequence]?.content ?? []).filter(
        (item): item is Event => item.kind === 'event',
      )

    // C closes on D, the stop its own voice wrote, not on the stray stop in
    // the voice beside it.
    expect(eventsOf(0, 0)[0]?.slurs[0]?.target).toBe(eventsOf(1, 0)[0]?.id)
    expect(eventsOf(1, 0)[1]?.slurs[0]?.target).toBe(eventsOf(2, 0)[0]?.id)
    expect(warnings.list().map((w) => w.message)).toEqual([
      'A slur ends where none had started, and is not carried over.',
    ])
  })

  // The measure a crossing is confirmed at, on the start's side, is the
  // pair's own measure or the one after it: a slur running into another voice
  // is closed there or in the measure that follows. Looking backwards instead
  // finds nothing, and the pair is read as the voice's own.
  test('confirms a crossing at the start from the measure after it', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS + note('C', '', '1'),
        note('D', slur('start'), '1'),
        // Voice 2 writes a stop where voice 1's slur has not reached yet,
        // and opens one of its own after it: an end left over on each side,
        // in the measure after voice 1's start.
        note('A', slur('stop'), '2') +
          note('B', slur('start'), '2') +
          '<backup><duration>8</duration></backup>' +
          '<note><rest/><duration>4</duration><type>quarter</type><voice>1</voice></note>' +
          note('E', slur('stop'), '1'),
      ),
      warnings,
    )
    const eventsOf = (measure: number, sequence: number) =>
      (score.parts[0]?.measures[measure]?.sequences[sequence]?.content ?? []).filter(
        (item): item is Event => item.kind === 'event',
      )

    // D's slur takes the nearer stop in the voice beside it, and the start
    // voice 2 leaves open closes on voice 1's stop: two slurs crossing the
    // two voices, with nothing left over. Read as voice 1's own, the two
    // stray ends beside it would both be reported instead.
    expect(eventsOf(1, 0)[0]?.slurs[0]?.target).toBe(eventsOf(2, 0)[0]?.id)
    expect(eventsOf(2, 0)[1]?.slurs[0]?.target).toBe(eventsOf(2, 1)[1]?.id)
    expect(warnings.list()).toEqual([])
  })

  // A grace note takes none of the measure's time, so it begins where the
  // note it ornaments begins. The slur from one to the other therefore has
  // both ends at one point, and the document says which end is which.
  test('joins a slur from a grace note to the note it ornaments', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS +
          '<note><grace/><pitch><step>B</step><octave>3</octave></pitch>' +
          '<type>eighth</type><voice>1</voice>' +
          '<notations><slur type="start" number="1"/></notations></note>' +
          note('C', slur('stop')),
      ),
      warnings,
    )
    const content = score.parts[0]?.measures[0]?.sequences[0]?.content ?? []
    const grace = content.flatMap((item) => (item.kind === 'grace' ? item.content : []))[0]
    const main = content.filter((item): item is Event => item.kind === 'event')[0]

    expect(grace?.slurs[0]?.target).toBe(main?.id)
    expect(main?.slurs).toEqual([])
    expect(warnings.list()).toEqual([])
  })

  // A grace note sounds before the beat, so its end comes first even where
  // another voice writes the other end at the same point ahead of it. A
  // left-hand grace flourish slurred up into the right hand's chord is
  // written that way round.
  test('joins a slur from a grace note into another voice at the same point', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS +
          note('C', slur('stop'), '1') +
          '<backup><duration>4</duration></backup>' +
          '<note><grace/><pitch><step>F</step><octave>2</octave></pitch>' +
          '<type>eighth</type><voice>2</voice>' +
          '<notations><slur type="start" number="1"/></notations></note>' +
          note('G', '', '2'),
      ),
      warnings,
    )
    const content = (score.parts[0]?.measures[0]?.sequences ?? []).flatMap(
      (sequence) => sequence.content,
    )
    const grace = content.flatMap((item) => (item.kind === 'grace' ? item.content : []))[0]
    const chord = content.filter((item): item is Event => item.kind === 'event')[0]

    expect(grace?.slurs[0]?.target).toBe(chord?.id)
    expect(warnings.list()).toEqual([])
  })

  test('reads which side of the notes the slur is drawn on', () => {
    const { events } = read(
      measures(
        DIVISIONS + note('C', slur('start', '1', ' placement="below"')) + note('G', slur('stop')),
      ),
    )

    expect(events[0]?.slurs[0]?.side).toBe('down')
  })

  test('reads the side from the orientation of the slur', () => {
    const { events } = read(
      measures(
        DIVISIONS + note('C', slur('start', '1', ' orientation="over"')) + note('G', slur('stop')),
      ),
    )

    expect(events[0]?.slurs[0]?.side).toBe('up')
  })

  test('lets the orientation of a slur outweigh its placement', () => {
    const { events } = read(
      measures(
        DIVISIONS +
          note('C', slur('start', '1', ' orientation="under" placement="above"')) +
          note('G', slur('stop')),
      ),
    )

    expect(events[0]?.slurs[0]?.side).toBe('down')
  })

  test.each([
    ['start', ' orientation="up"', '', 'orientation'],
    ['start', ' placement="over"', '', 'placement'],
    ['stop', '', ' orientation="up"', 'orientation'],
  ])(
    'reports a side of a slur %s that MusicXML does not define',
    (_edge, start, stop, attribute) => {
      const { events, warnings } = read(
        measures(
          DIVISIONS + note('C', slur('start', '1', start)) + note('G', slur('stop', '1', stop)),
        ),
      )

      expect(events[0]?.slurs).toEqual([{ target: events[1]?.id }])
      expect(warnings.map((w) => [w.code, w.element, w.attribute])).toEqual([
        ['unresolved:attribute-value', 'slur', attribute],
      ])
    },
  )

  test('takes the side of a slur from its placement where its orientation is undefined', () => {
    const { events, warnings } = read(
      measures(
        DIVISIONS +
          note('C', slur('start', '1', ' orientation="up" placement="below"')) +
          note('G', slur('stop')),
      ),
    )

    expect(events[0]?.slurs[0]?.side).toBe('down')
    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['unresolved:attribute-value', 'orientation'],
    ])
  })

  test('reports an undefined side of a slur of an undefined type too', () => {
    const { warnings } = read(measures(DIVISIONS + note('C', slur('x', '1', ' orientation="up"'))))

    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['unresolved:attribute-value', 'orientation'],
      ['unresolved:attribute-value', 'type'],
    ])
  })

  // An S-shaped slur bends one way at the start and the other at the end,
  // which MNX states as side and sideEnd.
  test('states the side the stop bends to as sideEnd where it differs', () => {
    const { events } = read(
      measures(
        DIVISIONS +
          note('C', slur('start', '1', ' orientation="over"')) +
          note('G', slur('stop', '1', ' orientation="under"')),
      ),
    )

    expect(events[0]?.slurs[0]?.side).toBe('up')
    expect(events[0]?.slurs[0]?.sideEnd).toBe('down')
  })

  test('leaves sideEnd unsaid where the stop restates the side of the start', () => {
    const { events, warnings } = read(
      measures(
        DIVISIONS +
          note('C', slur('start', '1', ' orientation="over"')) +
          note('G', slur('stop', '1', ' orientation="over"')),
      ),
    )

    expect(events[0]?.slurs[0]).toEqual({ target: events[1]?.id, side: 'up' })
    expect(warnings.map((w) => w.code)).not.toContain('unsupported:attribute')
  })

  // A "continue" edge marks a note partway along the slur. MNX states no
  // side there, so one the source writes is read and dropped rather than
  // reported as an unread attribute.
  test('passes over a side stated partway along the slur', () => {
    const { events, warnings } = read(
      measures(
        DIVISIONS +
          note('C', slur('start')) +
          note('D', slur('continue', '1', ' orientation="over" placement="above"')) +
          note('G', slur('stop')),
      ),
    )

    expect(events[0]?.slurs[0]?.target).toBe(events[2]?.id)
    expect(warnings.map((w) => w.code)).not.toContain('unsupported:attribute')
  })

  test('writes both slur sides onto schema-valid MNX', () => {
    const { mnx } = convertValid(
      measures(
        DIVISIONS +
          note('C', slur('start', '1', ' orientation="over"')) +
          note('G', slur('stop', '1', ' placement="below"')),
      ),
    )

    expect(JSON.stringify(mnx)).toContain('"side":"up"')
    expect(JSON.stringify(mnx)).toContain('"sideEnd":"down"')
  })

  test('reads the line type the slur is drawn with', () => {
    const { events } = read(
      measures(
        DIVISIONS + note('C', slur('start', '1', ' line-type="dashed"')) + note('G', slur('stop')),
      ),
    )

    expect(events[0]?.slurs[0]?.lineType).toBe('dashed')
  })

  // The slur is still converted, drawn as one that states no line type.
  test.each([
    ['the only note', note('C', slur('start', '1', ' line-type="wiggly"'))],
    [
      'a later note of a chord',
      note('C', slur('start')) +
        note('E', slur('start', '1', ' line-type="wiggly"')).replace('<note>', '<note><chord/>'),
    ],
  ])('reports a line type MusicXML does not define on %s', (_which, start) => {
    const { mnx, warnings } = convertValid(measures(DIVISIONS + start, note('G', slur('stop'))))

    expect(JSON.stringify(mnx)).toContain('"slurs"')
    expect(JSON.stringify(mnx)).not.toContain('lineType')
    expect(warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure])).toEqual([
      ['unresolved:attribute-value', 'slur', 'line-type', 1],
    ])
    expect(warnings[0]?.message).toBe(
      'A <slur> of line-type "wiggly" is not one MusicXML defines, and is not carried over.',
    )
  })

  test('writes the slur line type onto schema-valid MNX', () => {
    const { mnx } = convertValid(
      measures(
        DIVISIONS + note('C', slur('start', '1', ' line-type="dashed"')) + note('G', slur('stop')),
      ),
    )

    expect(JSON.stringify(mnx)).toContain('"lineType":"dashed"')
  })

  test('reports a slur the source never ends', () => {
    const { warnings } = read(measures(DIVISIONS + note('C', slur('start')) + note('G')))

    expect(warnings.map((w) => w.code)).toContain('unclosed:spanner')
  })

  // A slur may reach a measure-filling rest. The sequence-level full-measure
  // rest is not an event with an id, so a rest carrying a slur end stays a
  // plain event, as a rest with a lyric does, giving the slur a target.
  test('ends a slur on a measure-filling rest, which stays an event to carry it', () => {
    const fullRest =
      '<note><rest measure="yes"/><duration>4</duration><type>quarter</type><voice>1</voice>' +
      '<notations><slur type="stop" number="1"/></notations></note>'
    const { events, warnings } = read(measures(DIVISIONS + note('C', slur('start')), fullRest))
    const [first, rest] = events

    expect(rest?.body.kind).toBe('rest')
    expect(first?.slurs[0]?.target).toBe(rest?.id)
    expect(warnings).toEqual([])
  })

  test('writes the slur onto schema-valid MNX when it ends on a measure rest', () => {
    const fullRest =
      '<note><rest measure="yes"/><duration>4</duration><type>quarter</type><voice>1</voice>' +
      '<notations><slur type="stop" number="1"/></notations></note>'
    convertValid(measures(DIVISIONS + note('C', slur('start')), fullRest))
  })

  // The other endpoint, for the same reason: a slur beginning on the rest is
  // stated on the event it begins from, and the sequence-level rest is not one.
  test('starts a slur on a measure-filling rest, which stays an event to carry it', () => {
    const fullRest =
      '<note><rest measure="yes"/><duration>4</duration><type>quarter</type><voice>1</voice>' +
      '<notations><slur type="start" number="1"/></notations></note>'
    const { events, warnings } = read(measures(DIVISIONS + fullRest, note('G', slur('stop'))))
    const [rest, second] = events

    expect(rest?.body.kind).toBe('rest')
    expect(rest?.slurs[0]?.target).toBe(second?.id)
    expect(warnings).toEqual([])
  })

  // A slur only passing over the rest carries no endpoint, so it needs no event
  // to target. The rest keeps the sequence-level full-measure form.
  test('keeps the full-measure form when a slur only passes over the rest', () => {
    const contRest =
      '<note><rest measure="yes"/><duration>4</duration><type>quarter</type><voice>1</voice>' +
      '<notations><slur type="continue" number="1"/></notations></note>'
    const warnings = new WarningCollector()
    const score = readValid(
      measures(DIVISIONS + note('C', slur('start')), contRest, note('G', slur('stop'))),
      warnings,
    )
    const second = score.parts[0]?.measures[1]?.sequences[0]

    expect(second?.fullMeasure).toBeDefined()
    expect(second?.content).toEqual([])
  })
})

describe('the ends a spanner is keyed by', () => {
  // A tie routinely runs between voices, which MNX allows for with a
  // crossVoice target type, so the voice is not part of the match.
  test('joins a tie that runs from one voice into another', () => {
    const voiced = (step: string, voice: string, body: string) =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration>` +
      `<type>quarter</type><voice>${voice}</voice>${body}</note>`
    const collector = new WarningCollector()
    readValid(
      measures(
        DIVISIONS +
          voiced('C', '1', tied('start')) +
          '<backup><duration>4</duration></backup>' +
          voiced('C', '2', tied('stop')),
      ),
      collector,
    )

    expect(collector.list().filter((w) => w.code === 'unclosed:spanner')).toEqual([])
  })

  // Two hands can each sustain the same pitch at once, so two ties of one
  // pitch are open together. Keyed by pitch alone, the second start would
  // overwrite the first. Each resolves to its own voice's note.
  test('joins two ties of the same pitch open at once in different voices', () => {
    const voiced = (voice: string, body: string) =>
      `<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>` +
      `<type>quarter</type><voice>${voice}</voice>${body}</note>`
    const backup = '<backup><duration>4</duration></backup>'
    const collector = new WarningCollector()
    const score = readValid(
      measures(
        DIVISIONS + voiced('1', tied('start')) + backup + voiced('2', tied('start')),
        voiced('1', tied('stop')) + backup + voiced('2', tied('stop')),
      ),
      collector,
    )

    const isEvent = (item: { kind: string }): item is Event => item.kind === 'event'
    const allNotes = (score.parts[0]?.measures ?? [])
      .flatMap((measure) => measure.sequences.flatMap((sequence) => sequence.content))
      .filter(isEvent)
      .flatMap((event) => notesOf(event))
    const withTie = allNotes.filter((note) => note.ties.length > 0)

    expect(collector.list().filter((w) => w.code === 'unclosed:spanner')).toEqual([])
    expect(withTie).toHaveLength(2)
    expect(withTie.map((note) => note.ties[0])).toMatchObject([
      { kind: 'target', crossVoice: false },
      { kind: 'target', crossVoice: false },
    ])
  })

  // Sibelius leaves <voice> off the notes of a chord after the first.
  test('ties a chord member that names no voice from the voice of its chord', () => {
    const member =
      '<note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration>' +
      `<type>quarter</type>${tied('start')}</note>`
    const { notes, warnings } = read(
      measures(DIVISIONS + note('C') + member, note('E', tied('stop'))),
    )
    const [, e1, e2] = notes as [Note, Note, Note]

    expect(e1.ties).toEqual([{ kind: 'target', target: e2.id, crossVoice: false, nextNote: true }])
    expect(warnings).toEqual([])
  })

  test('tells apart ties of different pitch left open at once', () => {
    const { notes } = read(
      measures(
        DIVISIONS +
          note('C', tied('start')) +
          note('G', tied('start')) +
          note('G', tied('stop')) +
          note('C', tied('stop')),
      ),
    )
    const [c1, g1, g2, c2] = notes as [Note, Note, Note, Note]

    expect(c1.ties).toEqual([{ kind: 'target', target: c2.id, crossVoice: false }])
    expect(g1.ties).toEqual([{ kind: 'target', target: g2.id, crossVoice: false, nextNote: true }])
  })

  // In piano writing a slur routinely runs from one hand to the other, which
  // is a different voice and a different staff, so the number is scoped to the
  // part, not the voice.
  test('joins a slur that runs from one voice into another', () => {
    const voiced = (step: string, voice: string, body: string) =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration>` +
      `<type>quarter</type><voice>${voice}</voice>${body}</note>`
    const warnings = (() => {
      const collector = new WarningCollector()
      readValid(
        measures(
          DIVISIONS +
            voiced('C', '1', slur('start')) +
            '<backup><duration>4</duration></backup>' +
            voiced('G', '2', slur('stop')),
        ),
        collector,
      )
      return collector.list()
    })()

    expect(warnings.filter((w) => w.code === 'unclosed:spanner')).toEqual([])
  })

  // A slur cannot start and end on one note, so the stop closes the slur
  // opened before the note, whichever order the document writes the two in.
  test.each([
    ['one <notations>', `<notations><slur type="start"/><slur type="stop"/></notations>`],
    ['two <notations>', slur('start') + slur('stop')],
  ])('ends a slur and starts the next on a note writing the start first, in %s', (_, middle) => {
    const { events, warnings } = read(
      measures(DIVISIONS + note('C', slur('start')) + note('D', middle) + note('E', slur('stop'))),
    )
    const [first, second, third] = events as [Event, Event, Event]

    expect(first.slurs).toEqual([{ target: second.id, side: undefined }])
    expect(second.slurs).toEqual([{ target: third.id, side: undefined }])
    expect(warnings).toEqual([])
  })

  test('closes the most recently opened slur when two share a number', () => {
    const { events } = read(
      measures(
        DIVISIONS +
          note('C', slur('start')) +
          note('D', slur('start')) +
          note('E', slur('stop')) +
          note('F', slur('stop')),
      ),
    )
    const [outer, inner, first, second] = events as [Event, Event, Event, Event]

    // The inner slur closes first, the outer one second.
    expect(inner.slurs[0]?.target).toBe(first.id)
    expect(outer.slurs[0]?.target).toBe(second.id)
  })
})

describe('spanners on music that names no voice', () => {
  const bare = (step: string, body = '') =>
    `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>4</duration><type>quarter</type>${body}</note>`

  test('joins a tie', () => {
    const { notes } = read(measures(DIVISIONS + bare('C', tied('start')) + bare('C', tied('stop'))))

    expect(notes[0]?.ties).toEqual([
      { kind: 'target', target: notes[1]?.id, crossVoice: false, nextNote: true },
    ])
  })

  test('joins a slur that states no number either', () => {
    const unnumbered = (type: string) => `<notations><slur type="${type}"/></notations>`
    const { events } = read(
      measures(DIVISIONS + bare('C', unnumbered('start')) + bare('G', unnumbered('stop'))),
    )

    expect(events[0]?.slurs[0]?.target).toBe(events[1]?.id)
  })

  test('reads a slur drawn above the notes', () => {
    const { events } = read(
      measures(
        DIVISIONS + bare('C', slur('start', '1', ' placement="above"')) + bare('G', slur('stop')),
      ),
    )

    expect(events[0]?.slurs[0]?.side).toBe('up')
  })
})

describe('spanner markings that are not simply a start or a stop', () => {
  test('passes over a slur marked as continuing, which MNX has no need of', () => {
    const { events, warnings } = read(
      measures(
        DIVISIONS +
          note('C', slur('start')) +
          note('D', slur('continue')) +
          note('E', slur('stop')),
      ),
    )

    expect(warnings).toEqual([])
    expect(events[0]?.slurs[0]?.target).toBe(events[2]?.id)
  })

  test('reports a slur it has no reading for', () => {
    const { warnings } = read(
      measures(DIVISIONS + note('C', '<notations><slur type="backward hook"/></notations>')),
    )

    expect(warnings.map((w) => w.message)).toContain(
      'A <slur> of type "backward hook" is not one MusicXML defines, and is not carried over.',
    )
  })

  test.each([
    ['tie', '<tie/>'],
    ['slur', '<notations><slur/></notations>'],
  ])('reports a %s that states no type at all', (kind, markup) => {
    const { warnings } = read(measures(DIVISIONS + note('C', markup)))

    expect(warnings.map((w) => [w.code, w.message])).toContainEqual([
      'missing:attribute',
      `A <${kind}> states no type, and is not carried over.`,
    ])
  })

  test('reads a let-ring <tie> as an lv tie', () => {
    const { notes, warnings } = read(measures(DIVISIONS + note('C', '<tie type="let-ring"/>')))

    expect(notes[0]?.ties).toEqual([{ kind: 'letRing' }])
    // A let-ring is a type this reader has a reading for, so it is not one of
    // the types it reports.
    expect(warnings).toEqual([])
  })

  // MusicXML defines a tie's type as start or stop, so another is the
  // source's problem, not a gap in this converter.
  test('reports a tie type MusicXML does not define', () => {
    const { warnings } = read(measures(DIVISIONS + note('C', '<tie type="bogus"/>')))

    expect(warnings.map((w) => [w.code, w.element, w.attribute, w.message])).toContainEqual([
      'unresolved:attribute-value',
      'tie',
      'type',
      'A <tie> of type "bogus" is not one MusicXML defines, and is not carried over.',
    ])
  })
})

// The stop of a span can cover a point earlier than where it is written, as
// an octave shift's stop covers the last event before it. The two ends can
// interleave through a backup or forward so that the stop sits past the start
// while the point it covers falls before it; joined, the span would end
// before it starts.
// An unclosed end is reported once the part is whole, at the element it is
// written with.
describe('where an end with nothing to join is reported', () => {
  // An end is reported once the part is whole, but stands where its element is
  // written, before a loss written in a later measure.
  const wedge = (type: string, words = '') =>
    `<direction><direction-type>${words}<wedge type="${type}"/></direction-type></direction>`
  const shift = (type: string) =>
    `<direction><direction-type><octave-shift type="${type}"/></direction-type></direction>`
  test.each([
    ['a tie', note('C', tied('stop')), ['tie']],
    ['a slur', note('C', slur('stop')), ['slur']],
    ['a hairpin', wedge('stop') + note('C'), ['wedge']],
    ['an octave shift', shift('stop') + note('C'), ['octave-shift']],
    [
      'a tie that is never drawn',
      note('C', '<tie type="start"/>') + note('C', '<tie type="stop"/>'),
      ['tie'],
    ],
    [
      'dynamic letters at a hairpin stop that closes nothing',
      wedge('stop', '<dynamics><other-dynamics>sp</other-dynamics></dynamics>') + note('C'),
      ['other-dynamics', 'wedge'],
    ],
  ])('reports %s before a loss in a later measure', (_what, body, elements) => {
    const { warnings } = read(
      measures(
        DIVISIONS + body,
        note('C', '<notations><ornaments><trill-mark/></ornaments></notations>'),
      ),
    )

    expect(warnings.map((w) => [w.context.measure, w.element])).toEqual([
      ...elements.map((element) => [1, element]),
      [2, 'trill-mark'],
    ])
  })

  // The stop restates the one before it, and nothing is lost.
  test('reports no slur stop written twice on one note', () => {
    const { events, warnings } = read(
      measures(
        DIVISIONS +
          note('C', slur('start')) +
          note(
            'D',
            '<notations><slur type="stop" number="1"/><slur type="stop" number="1"/></notations>',
          ),
      ),
    )

    expect(events[0]?.slurs).toEqual([{ target: events[1]?.id, side: undefined }])
    expect(warnings).toEqual([])
  })

  test.each([
    [
      'bending another way',
      note(
        'D',
        '<notations><slur type="stop" number="1"/><slur type="stop" number="1" orientation="under"/></notations>',
      ),
    ],
    [
      'on the note a grace note before it ornaments',
      note('D', slur('stop'))
        .replace('<note>', '<note><grace/>')
        .replace('<duration>4</duration>', '') + note('E', slur('stop')),
    ],
  ])('reports a second slur stop at one point %s', (_how, stops) => {
    const { warnings } = read(
      measures(
        DIVISIONS +
          note('C', '<notations><slur type="start" number="1" placement="above"/></notations>') +
          stops,
      ),
    )

    expect(warnings.map((w) => w.message)).toEqual([
      'A slur ends where none had started, and is not carried over.',
    ])
  })

  test('reports a second slur stop on a later note', () => {
    const { warnings } = read(
      measures(
        DIVISIONS + note('C', slur('start')) + note('D', slur('stop')) + note('E', slur('stop')),
      ),
    )

    expect(warnings.map((w) => w.message)).toEqual([
      'A slur ends where none had started, and is not carried over.',
    ])
  })

  // A spanner end is reported after what the note it is written on reports as
  // the note is read, such as a notehead MNX has no shape for, written before it.
  test('reports an end after the losses of its own note', () => {
    const { warnings } = read(
      measures(DIVISIONS + note('C', '<notehead>la</notehead>' + tied('start'))),
    )

    expect(warnings.map((w) => w.element)).toEqual(['notehead', 'tie'])
  })

  // Among themselves, the ends of one note are reported in the order of the
  // lines they are written on, though ties are read before slurs.
  test('reports the ends of one note in the order of their lines', () => {
    const { warnings } = read(
      measures(
        DIVISIONS +
          note('C', '<notations>\n<slur type="start"/>\n<tied type="start"/>\n</notations>'),
      ),
    )

    expect(warnings.map((w) => w.element)).toEqual(['slur', 'tied'])
  })

  // The reader takes a note's stops before its starts, but reports them in
  // the order the note writes them.
  test.each([
    ['ties', note('C', '<tie type="start"/><tie type="stop"/>'), ['tie', 'tie']],
    [
      'tied edges',
      note('C', '<notations><tied type="start"/><tied type="stop"/></notations>'),
      ['tied', 'tied'],
    ],
    [
      'slurs',
      note('C', '<notations><slur type="start"/><slur type="stop"/></notations>'),
      ['slur', 'slur'],
    ],
  ])('reports the %s of one note in the order the note writes them', (_what, body, elements) => {
    const { warnings } = read(measures(DIVISIONS + body))

    expect(warnings.map((w) => [w.element, w.message.split(' ')[2]])).toEqual([
      [elements[0], 'starts'],
      [elements[1], 'ends'],
    ])
  })

  test.each([
    ['a <tie>', 'tie', '\n<tie type="stop"/>\n<notations><tied type="stop"/></notations>'],
    ['a <tied> with no <tie>', 'tied', '\n<notations>\n<tied type="stop"/></notations>'],
    ['a <slur>', 'slur', '\n<notations>\n<slur type="stop"/></notations>'],
  ])('reports %s at its own line', (_what, element, body) => {
    const source = measures(DIVISIONS + note('C', body))
    const { warnings } = read(source)

    const line = source.split('\n').findIndex((text) => text.includes(`<${element} `)) + 1
    expect(warnings.map((w) => [w.code, w.element, w.context.line])).toEqual([
      ['unclosed:spanner', element, line],
    ])
  })
})

describe('pairing the two ends of a span', () => {
  const spanEnd = (
    kind: 'start' | 'stop',
    position: Fraction,
    covers: Fraction,
    measure = 0,
  ): SpanEnd<string, undefined> => {
    const place = {
      number: '1',
      measure,
      position,
      covers: { measure, position: covers },
      where: WRITTEN,
    }
    return kind === 'start'
      ? { ...place, kind, payload: 'span' }
      : { ...place, kind, stop: undefined }
  }

  test('reports a stop covering a point before its start instead of joining it', () => {
    const joined: string[] = []
    const reported: string[] = []

    pairSpans<string, undefined>(
      [
        spanEnd('start', fraction(3, 4), fraction(3, 4)),
        spanEnd('stop', fraction(7, 8), fraction(0)),
      ],
      (payload) => joined.push(payload),
      (reason) => reported.push(reason),
    )

    expect(joined).toEqual([])
    expect(reported).toEqual(['backwards-stop'])
  })

  test('joins a stop covering the very point where its start sits', () => {
    const joined: string[] = []
    const reported: string[] = []

    pairSpans<string, undefined>(
      [
        spanEnd('start', fraction(3, 4), fraction(3, 4)),
        spanEnd('stop', fraction(7, 8), fraction(3, 4)),
      ],
      (payload) => joined.push(payload),
      (reason) => reported.push(reason),
    )

    expect(joined).toEqual(['span'])
    expect(reported).toEqual([])
  })

  // The point a stop covers falls before its start only where the two are in
  // one measure. A stop in a later measure covering the first beat of it is
  // an ordinary span across a barline, which is most of them.
  test('joins a stop in a later measure covering a point before its start', () => {
    const joined: string[] = []
    const reported: string[] = []
    const start = spanEnd('start', fraction(3, 4), fraction(3, 4))
    const stop = spanEnd('stop', fraction(0), fraction(0), 1)

    pairSpans<string, undefined>(
      [start, stop],
      (payload) => joined.push(payload),
      (reason) => reported.push(reason),
    )

    expect(joined).toEqual(['span'])
    expect(reported).toEqual([])
  })
})

// Whether a voice's slurs of one number are that voice's own, and what a
// measure of them leaves over, decide whether the voice keeps its own pairing
// or joins the pass across the part. Through a whole score, a wrong answer
// mostly reaches the same joins, because the pass hands back what it cannot
// pair and prefers a stop's own voice. These tests ask each question directly.
describe('whether a voice accounts for its own slurs', () => {
  // A start carries the slur it opens and a stop names the event it ends on.
  // Neither answer below reads either one, so one bare event stands for both.
  const event: Event = {
    kind: 'event',
    id: 'ev',
    staff: undefined,
    value: { base: 'quarter', dots: 0 },
    slurs: [],
    lyrics: new Map(),
    stemDirection: undefined,
    markings: {},
    fermata: undefined,
    body: {
      kind: 'notes',
      notes: [
        {
          id: 'note',
          pitch: { step: 'C', octave: 4, alter: 0 },
          ties: [],
          accidentalDisplay: undefined,
          staff: undefined,
        },
      ],
      kitNotes: [],
    },
  }

  const slurEnd = (kind: 'start' | 'stop', index: number): SlurEnd => {
    const place = {
      number: '1',
      measure: 0,
      position: fraction(index, 4),
      covers: { measure: 0, position: fraction(index, 4) },
      where: WRITTEN,
    }
    return kind === 'start'
      ? {
          ...place,
          kind,
          payload: { event, note: undefined, side: undefined, lineType: undefined },
        }
      : { ...place, kind, stop: { event, note: undefined, sideEnd: undefined } }
  }

  const stream = (...kinds: readonly ('start' | 'stop')[]) =>
    kinds.map((kind, index) => slurEnd(kind, index))

  test.each([
    ['one slur opened and closed', ['start', 'stop'], true],
    ['two slurs one after the other', ['start', 'stop', 'start', 'stop'], true],
    ['nothing at all', [], true],
    ['a slur left open', ['start'], false],
    ['a stop with nothing open', ['stop'], false],
    ['a stop before the start', ['stop', 'start'], false],
    // Two slurs of one number open at once say nothing about which stop
    // closes which, so the voice is not accounting for them either.
    ['two slurs of one number open at once', ['start', 'start', 'stop', 'stop'], false],
  ] as const)('reads %s as %s', (_what, kinds, own) => {
    expect(accountsForItself(stream(...kinds))).toBe(own)
  })

  // What one measure of one voice leaves over, which another voice's pair is
  // compared with: a start over on one side, a stop over on the other.
  test.each([
    ['nothing over', ['start', 'stop'], 'none'],
    ['a start over', ['start'], 'unclosed'],
    ['a stop over', ['stop'], 'orphan'],
    ['one of each', ['stop', 'start'], 'both'],
    ['two starts over', ['start', 'start'], 'unclosed'],
    ['two stops over', ['stop', 'stop'], 'orphan'],
    ['a slur closed and a stop over', ['start', 'stop', 'stop'], 'orphan'],
  ] as const)('leaves %s', (_what, kinds, residue) => {
    expect(measureResidue(stream(...kinds))).toBe(residue)
  })
})

// Which end is read first decides which start a stop closes. Each test below
// states one comparator rule by the outcome it produces.
describe('the order the ends of a span are read in', () => {
  const end = (
    kind: 'start' | 'stop',
    measure: number,
    position: Fraction,
    payload = 'span',
    grace?: boolean,
  ): SpanEnd<string, undefined> => {
    const place = {
      number: '1',
      measure,
      position,
      covers: { measure, position },
      where: WRITTEN,
      ...(grace === undefined ? {} : { grace }),
    }
    return kind === 'start' ? { ...place, kind, payload } : { ...place, kind, stop: undefined }
  }

  function pair(
    ends: readonly SpanEnd<string, undefined>[],
    atSamePoint?: 'stop-first' | 'as-written',
  ) {
    const joined: string[] = []
    const reported: string[] = []
    pairSpans<string, undefined>(
      ends,
      (payload) => joined.push(payload),
      (reason) => reported.push(reason),
      atSamePoint === undefined ? {} : { atSamePoint },
    )
    return { joined, reported }
  }

  // Two ends alike in every way the comparator checks are separated by the
  // order the document writes them in, and by nothing else. Two spans of one
  // number opening at one point stack, so which of them a later stop closes
  // is that order's to decide.
  test('keeps two starts at one point in the order the document writes them', () => {
    const { joined, reported } = pair([
      end('start', 1, fraction(0), 'first'),
      end('start', 1, fraction(0), 'second'),
      end('stop', 1, fraction(1, 4)),
      end('stop', 1, fraction(1, 2)),
    ])

    // A stop closes the most recently opened span, so the second one written
    // is the one the earlier stop closes.
    expect(joined).toEqual(['second', 'first'])
    expect(reported).toEqual([])
  })

  // The measure comes first, before anything inside it. The ends are handed
  // over out of order here, which the reader does not do, to test the
  // comparator on its own.
  test('reads an earlier measure before a later one, whatever order they arrive in', () => {
    expect(pair([end('stop', 3, fraction(0)), end('start', 1, fraction(0))])).toEqual({
      joined: ['span'],
      reported: [],
    })
  })

  // A grace note sounds before the beat, so its end comes first however the
  // document writes the two. Either order of writing, since another voice can
  // write the beat note's end ahead of the grace note that opens it.
  test.each([
    ['the grace end written first', true],
    ['the grace end written second', false],
  ])('reads a grace end before a beat end at the same point, with %s', (_what, graceFirst) => {
    const grace = end('start', 0, fraction(1, 4), 'span', true)
    const beat = end('stop', 0, fraction(1, 4), 'span', false)

    expect(pair(graceFirst ? [grace, beat] : [beat, grace], 'as-written')).toEqual({
      joined: ['span'],
      reported: [],
    })
  })

  // The same rule read through the reader, which is where the flag is set. A
  // note joining the chord before it is not a grace note, whatever the chord
  // is: its tie is a beat end, so a grace end at the same point in another
  // voice is read first and closes nothing.
  test('reads a grace end before the end a chord member carries', () => {
    const { warnings } = readAllVoices(
      measures(
        DIVISIONS +
          note('E') +
          '<note><chord/><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
          `<type>quarter</type><voice>1</voice>${tied('start')}</note>` +
          '<backup><duration>4</duration></backup>' +
          '<note><grace/><pitch><step>C</step><octave>4</octave></pitch><type>eighth</type>' +
          `<voice>2</voice>${tied('stop')}</note>` +
          note('G', '', '2'),
      ),
    )

    // Reported in document order: the chord member is written first.
    expect(warnings.map((one) => one.message)).toEqual([
      'A tie starts on a note that nothing ties to, and is not carried over.',
      'A tie ends on a note where none had started, and is not carried over.',
    ])
  })

  // Under stop-first a stop at the same point as a start closes what was open
  // before it rather than that start: an octave shift's stop covers the last
  // event before it, which is the event the next shift starts on.
  test('reads a stop before a start at the same point where the caller asks for it', () => {
    expect(pair([end('start', 0, fraction(1, 2)), end('stop', 0, fraction(1, 2))])).toEqual({
      joined: [],
      reported: ['orphan-stop', 'unclosed-start'],
    })
  })

  // Asked for the document's own order instead, the same two ends pair.
  test('reads them as written where the caller asks for that', () => {
    expect(
      pair([end('start', 0, fraction(1, 2)), end('stop', 0, fraction(1, 2))], 'as-written'),
    ).toEqual({ joined: ['span'], reported: [] })
  })

  // Reading a stop before a start is a rule about the two kinds. Two stops at
  // one point are not parted by it, so they close in the order they were
  // written: the first closes the last start opened, as any stop does.
  test('keeps two stops at one point in the order they were written', () => {
    const joined: string[] = []
    pairSpans<string, undefined>(
      [
        end('start', 0, fraction(0), 'first'),
        end('start', 0, fraction(1, 4), 'second'),
        { ...end('stop', 0, fraction(1, 2)), covers: { measure: 0, position: fraction(1, 2) } },
        { ...end('stop', 0, fraction(1, 2)), covers: { measure: 0, position: fraction(3, 8) } },
      ],
      (payload, stop) => joined.push(`${payload} covering ${String(stop.covers.position.den)}`),
      () => undefined,
    )

    expect(joined).toEqual(['second covering 2', 'first covering 8'])
  })

  // Two ends a rule cannot part keep the order the document wrote them in, so
  // a stop closes the later of two starts written at one point.
  test('keeps two ends of one kind at one point in the order they were written', () => {
    expect(
      pair([
        end('start', 0, fraction(0), 'first'),
        end('start', 0, fraction(0), 'second'),
        end('stop', 0, fraction(1, 2)),
      ]),
    ).toEqual({ joined: ['second'], reported: ['unclosed-start'] })
  })
})

describe('ids', () => {
  test('gives every event and note a distinct one', () => {
    const { events, notes } = read(measures(DIVISIONS + note('C') + note('G')))
    const all = [...events.map((e) => e.id), ...notes.map((n) => n.id)]

    expect(new Set(all).size).toBe(all.length)
  })
})

// The ties joined by time are joined before the other rules run, and those
// rules reach the same pairs for most scores, so a test through a whole
// score cannot see what this pass decides.
describe('pairing ties by time', () => {
  interface At {
    sounded: number
    line?: string
    voice?: string
    grace?: boolean
    graceKeys?: string[][]
  }
  const target = (id: string): TieTarget => ({ id, ties: [] })
  const tieEnd = (kind: 'start' | 'stop', id: string, at: At): LinedTieEnd => {
    const graceKeys = at.graceKeys ?? []
    const place = {
      number: 'E',
      measure: 0,
      position: fraction(0),
      covers: { measure: 0, position: fraction(0) },
      where: WRITTEN,
      voice: at.voice ?? '1',
      grace: at.grace ?? false,
      sounded: at.sounded,
      gracesBefore: graceKeys.length,
      line: {
        voice: at.line ?? '1',
        staff: undefined,
        sounded: at.sounded,
        gracesBefore: graceKeys.length,
        graceKeys,
      },
    }
    const note = target(id)
    return kind === 'start'
      ? {
          ...place,
          kind,
          payload: {
            note,
            until: fraction(0),
            reachesBarline: false,
            sides: [],
            drawn: true,
          },
        }
      : { ...place, kind, stop: { note, sides: [], drawn: true, inferred: false } }
  }
  const joined = (...ends: LinedTieEnd[]): string[][] => joinedOwning(() => false, ...ends)
  const joinedOwning = (
    owns: (start: LinedTieEnd, stop: LinedTieEnd) => boolean,
    ...ends: LinedTieEnd[]
  ): string[][] => {
    const pairs: string[][] = []
    pairTouching(ends, owns, (start, stop) =>
      pairs.push([start.payload.note.id, stop.stop.note.id]),
    )
    return pairs
  }
  const graceStart = tieEnd('start', 'grace', { sounded: 1, grace: true })

  test('joins a grace note into the note it ornaments, past its own place in the grace notes', () => {
    expect(joined(graceStart, tieEnd('stop', 'note', { sounded: 2, graceKeys: [['E']] }))).toEqual([
      ['grace', 'note'],
    ])
  })

  test('joins a grace note past a grace note of another pitch', () => {
    const stop = tieEnd('stop', 'note', { sounded: 3, graceKeys: [['E'], ['D']] })

    expect(joined(graceStart, stop)).toEqual([['grace', 'note']])
  })

  test('does not join a grace note past a grace note of its pitch', () => {
    const stop = tieEnd('stop', 'note', { sounded: 3, graceKeys: [['E'], ['E']] })

    expect(joined(graceStart, stop)).toEqual([])
  })

  test("does not join a grace note past a grace note of its pitch in the stop's line", () => {
    const start = tieEnd('start', 'grace', { sounded: 5, line: '2', grace: true })
    const stop = tieEnd('stop', 'note', { sounded: 2, graceKeys: [['E']] })

    expect(joined(start, stop)).toEqual([])
  })

  test('joins a stop in another voice that only a start already joined owns', () => {
    const owner = tieEnd('start', 'owner', { sounded: 1 })
    const ownStop = tieEnd('stop', 'own', { sounded: 2 })
    const other = tieEnd('start', 'other', { sounded: 1, line: '2', voice: '2' })
    const stop = tieEnd('stop', 'stop', { sounded: 1, line: '3', voice: '3' })

    expect(joinedOwning((start) => start === owner, owner, ownStop, other, stop)).toEqual([
      ['owner', 'own'],
      ['other', 'stop'],
    ])
  })

  test('leaves an end whose note no sequence holds to the other rules', () => {
    const stop = { ...tieEnd('stop', 'note', { sounded: 2 }), line: undefined }

    expect(joined(graceStart, stop)).toEqual([])
  })
})
