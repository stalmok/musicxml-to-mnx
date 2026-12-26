// The words under the notes, and which way a stem points. A note carries one
// <lyric> per verse, and each says how its syllable joins the ones around it.
// MNX states the lyric on the event, keyed by verse, with a line type where
// the syllable is part of a word.

import { readValid } from '../../../tests/support/read.js'
import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { WarningCollector } from '../shared/collector.js'
import type { Event } from '../../model/score.js'

function note(step: string, body = ''): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>4</duration><type>quarter</type>${body}</note>`
  )
}

function lyric(text: string, syllabic = 'single', number = '1'): string {
  return `<lyric number="${number}"><syllabic>${syllabic}</syllabic><text>${text}</text></lyric>`
}

function measure(body: string): string {
  return (
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>4</divisions></attributes>' +
    `${body}</measure></part></score-partwise>`
  )
}

function read(source: string) {
  const warnings = new WarningCollector()
  const score = readValid(source, warnings)
  const events = (score.parts[0]?.measures[0]?.sequences[0]?.content ?? []).filter(
    (item): item is Event => item.kind === 'event',
  )
  return { events, warnings: warnings.list() }
}

describe('lyrics', () => {
  test('states the syllable on the event, keyed by verse', () => {
    const { events } = read(measure(note('C', lyric('Are'))))

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'Are', type: undefined }]]))
  })

  test('reads a word split across notes as a start, middle and end', () => {
    const { events } = read(
      measure(note('C', lyric('Brun', 'begin')) + note('D', lyric('nen', 'end'))),
    )

    expect(events[0]?.lyrics.get('1')?.type).toBe('start')
    expect(events[1]?.lyrics.get('1')?.type).toBe('end')
  })

  test('reads a middle syllable', () => {
    const { events } = read(measure(note('C', lyric('ll', 'middle'))))

    expect(events[0]?.lyrics.get('1')?.type).toBe('middle')
  })

  test('leaves the type off a syllable that stands on its own', () => {
    const { events } = read(measure(note('C', lyric('vor', 'single'))))

    expect(events[0]?.lyrics.get('1')?.type).toBeUndefined()
  })

  test('keeps the verses apart by their number', () => {
    const { events } = read(
      measure(note('C', lyric('Are', 'single', '1') + lyric('Am', 'single', '2'))),
    )

    expect(events[0]?.lyrics).toEqual(
      new Map([
        ['1', { text: 'Are', type: undefined }],
        ['2', { text: 'Am', type: undefined }],
      ]),
    )
  })

  test('reads a lyric with no syllabic as standing on its own', () => {
    const { events } = read(measure(note('C', '<lyric number="1"><text>Ah</text></lyric>')))

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'Ah', type: undefined }]]))
  })

  test('drops the whitespace around a syllable, which nobody sings', () => {
    const { events } = read(measure(note('C', '<lyric number="1"><text>o </text></lyric>')))

    expect(events[0]?.lyrics.get('1')?.text).toBe('o')
  })

  // Two syllables sung on one note are written as two <text>s, and the space
  // between them is the source saying they are two words. Trimming the ends
  // of the join must not reach it.
  test('keeps the space the source put between two syllables', () => {
    const { events } = read(
      measure(note('C', '<lyric number="1"><text>y</text><text>  </text><text>a</text></lyric>')),
    )

    expect(events[0]?.lyrics.get('1')?.text).toBe('y  a')
  })

  // A syllabic of "end" over a space is how a source closes a melisma with
  // nothing drawn. There is no syllable in it, so there is no verse.
  test('reads a syllable of nothing but whitespace as stating no words', () => {
    const { events, warnings } = read(
      measure(note('C', '<lyric number="1"><syllabic>end</syllabic><text> </text></lyric>')),
    )

    expect(events[0]?.lyrics.size).toBe(0)
    expect(warnings).toEqual([])
  })

  test('reports a syllabic MusicXML does not define rather than dropping the type', () => {
    const { warnings } = read(
      measure(note('C', '<lyric number="1"><syllabic>trailing</syllabic><text>x</text></lyric>')),
    )

    expect(warnings.map((w) => [w.code, w.element, w.message])).toContainEqual([
      'unresolved:element-value',
      'syllabic',
      'A <syllabic> of "trailing" is not one MusicXML defines, so the syllable is ' +
        'converted with no type.',
    ])
  })

  test('takes a lyric with no verse number as the first verse', () => {
    const { events } = read(measure(note('C', '<lyric><text>Ah</text></lyric>')))

    expect([...(events[0]?.lyrics.keys() ?? [])]).toEqual(['1'])
  })

  test('gives a note no lyrics when it carries none', () => {
    const { events } = read(measure(note('C')))

    expect(events[0]?.lyrics.size).toBe(0)
  })

  // MNX's event lyric states a text and a type, and nothing about visibility.
  // A hidden lyric is reported under the "print-object" code, like every
  // hidden element.
  test('reports a lyric hidden with print-object="no", and draws it anyway', () => {
    const { events, warnings } = read(
      measure(note('C', '<lyric number="1" print-object="no"><text>Ah</text></lyric>')),
    )

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'Ah', type: undefined }]]))
    expect(warnings).toMatchObject([
      {
        code: 'unrepresentable:attribute',
        message:
          'A <lyric> hidden with print-object="no" is drawn anyway, because MNX cannot ' +
          'mark it invisible.',
        element: 'lyric',
        attribute: 'print-object',
      },
    ])
  })

  // Hiding a lyric that draws no words hides nothing, so there is nothing to
  // report about the hiding. The <extend> continues a melisma line no
  // syllable starts, which reports itself.
  test('says nothing about hiding a lyric that draws no words', () => {
    const { warnings } = read(
      measure(note('C', '<lyric number="1" print-object="no"><extend/></lyric>')),
    )

    expect(warnings.map((w) => w.element)).toEqual(['extend'])
  })
})

describe('stem direction', () => {
  test('reads a stem pointing up', () => {
    const { events } = read(measure(note('C', '<stem>up</stem>')))

    expect(events[0]?.stemDirection).toBe('up')
  })

  test('reads a stem pointing down', () => {
    const { events } = read(measure(note('C', '<stem>down</stem>')))

    expect(events[0]?.stemDirection).toBe('down')
  })

  // MNX states only up or down; "none" and "double" have no place there.
  test.each(['none', 'double'])('leaves the direction unset where the stem is %s', (stem) => {
    const { events, warnings } = read(measure(note('C', `<stem>${stem}</stem>`)))

    expect(events[0]?.stemDirection).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:stem-direction'])
  })

  test('reports a stem MusicXML does not define', () => {
    const { events, warnings } = read(measure(note('C', '<stem>sideways</stem>')))

    expect(events[0]?.stemDirection).toBeUndefined()
    expect(warnings.map((w) => [w.code, w.element, w.message])).toEqual([
      [
        'unresolved:element-value',
        'stem',
        'A <stem> of "sideways" is not one MusicXML defines, and is not carried over.',
      ],
    ])
  })

  test('leaves the direction unset where there is no stem', () => {
    const { events } = read(measure(note('C')))

    expect(events[0]?.stemDirection).toBeUndefined()
  })
})

// A verse is not always one <text>. Where two syllables are sung on one
// note, as is common in French, MusicXML writes each as its own <text> with
// the elision character between them.
describe('a verse written as several pieces', () => {
  test('joins the pieces with whatever the source put between them', () => {
    const { events, warnings } = read(
      measure(
        note(
          'C',
          '<lyric number="1"><syllabic>end</syllabic><text>le</text>' +
            '<elision> </elision><text>aux</text></lyric>',
        ),
      ),
    )

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'le aux', type: 'end' }]]))
    expect(warnings).toEqual([])
  })

  // Some exporters write the pieces with no <elision>. Nothing is added
  // between them.
  test('joins them with nothing where the source states no elision', () => {
    const { events } = read(
      measure(
        note(
          'C',
          '<lyric number="1"><syllabic>end</syllabic><text>_</text><text> rait</text></lyric>',
        ),
      ),
    )

    expect(events[0]?.lyrics.get('1')?.text).toBe('_ rait')
  })

  // A pretty-printer writes each <text> on its own indented line, so the
  // pieces arrive with the line break inside them. hensel-1-sehnsucht writes
  // the same verse both ways: "2." and "\u00a0\u00a0Horch!" run together,
  // while "1." carries the break.
  test('drops a line break the source only wrote to lay the pieces out', () => {
    const { events } = read(
      measure(
        note(
          'C',
          '<lyric number="1"><syllabic>single</syllabic><text>1.\n</text>' +
            '<text>\u00a0\u00a0Fern\n</text><text></text></lyric>',
        ),
      ),
    )

    expect(events[0]?.lyrics.get('1')?.text).toBe('1.\u00a0\u00a0Fern')
  })

  // A no-break space is an indent the source draws. Trimming each piece would
  // remove it and join "y" and "a" as "ya".
  test('keeps a no-break space the line break was written around', () => {
    const { events } = read(
      measure(note('C', '<lyric number="1"><text>y\n</text><text>\u00a0\u00a0a</text></lyric>')),
    )

    expect(events[0]?.lyrics.get('1')?.text).toBe('y\u00a0\u00a0a')
  })

  // The rule turns on the line break, so a plain space between two pieces is
  // still the separator the source chose.
  test('keeps a space between the pieces where no line break was written', () => {
    const { events } = read(
      measure(note('C', '<lyric number="1"><text>le </text><text>aux</text></lyric>')),
    )

    expect(events[0]?.lyrics.get('1')?.text).toBe('le aux')
  })

  test('reports the syllabics it cannot state, keeping the first', () => {
    const { events, warnings } = read(
      measure(
        note(
          'C',
          '<lyric number="1"><syllabic>begin</syllabic><text>to</text>' +
            '<elision>-</elision><syllabic>end</syllabic><text>day</text></lyric>',
        ),
      ),
    )

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'to-day', type: 'start' }]]))
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:lyric-syllabic'])
  })

  test('reports the syllabics it cannot state at the first one not converted', () => {
    const source = measure(
      note(
        'C',
        '<lyric number="1"><syllabic>begin</syllabic><text>to</text>\n' +
          '<elision>-</elision><syllabic>end</syllabic><text>day</text></lyric>',
      ),
    )
    const { warnings } = read(source)

    const second = source.split('\n').findIndex((line) => line.includes('<syllabic>end')) + 1
    expect(warnings.map((w) => [w.element, w.context.line])).toEqual([['syllabic', second]])
  })

  // A <lyric> holding only an <extend> is how MusicXML continues a melisma
  // under a later note. There is no syllable in it to write.
  test('states no verse for a lyric that is only a melisma line', () => {
    const { events } = read(measure(note('C', '<lyric number="1"><extend/></lyric>')))

    expect(events[0]?.lyrics.size).toBe(0)
  })
})

// The source states which verse is which; the document states their order,
// so a consumer need not infer it from where each verse first appears.
describe('the order of the verse lines', () => {
  test('states the lines in verse order, not appearance order', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', lyric('la', 'single', '2')) +
          note('D', lyric('one', 'single', '1') + lyric('two', 'single', '2')) +
          note('E', lyric('ten', 'single', '10')),
      ),
    )

    expect(mnx.global.lyrics).toEqual({ lineOrder: ['1', '2', '10'] })
    expect(warnings).toEqual([])
  })

  test('states the order of two verses', () => {
    const { mnx } = convertValid(
      measure(note('C', lyric('one', 'single', '1') + lyric('two', 'single', '2'))),
    )

    expect(mnx.global.lyrics).toEqual({ lineOrder: ['1', '2'] })
  })

  test('states no order for a single verse, which has none to state', () => {
    const { mnx } = convertValid(measure(note('C', lyric('la'))))

    expect('lyrics' in mnx.global).toBe(false)
  })

  test('states no order where nothing sings', () => {
    const { mnx } = convertValid(measure(note('C')))

    expect('lyrics' in mnx.global).toBe(false)
  })

  // Twelve divisions to the quarter, so a triplet eighth and a tremolo's
  // halved half note each take a whole number of them.
  function pitched(step: string, duration: number, type: string, body = ''): string {
    return (
      `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
      `<duration>${String(duration)}</duration><type>${type}</type>${body}</note>`
    )
  }
  const ratio = (actual: number, normal: number) =>
    `<time-modification><actual-notes>${String(actual)}</actual-notes>` +
    `<normal-notes>${String(normal)}</normal-notes></time-modification>`
  const second = lyric('two', 'single', '2')

  test.each([
    [
      'a tuplet',
      pitched(
        'C',
        4,
        'eighth',
        second + ratio(3, 2) + '<notations><tuplet type="start"/></notations>',
      ) +
        pitched('D', 4, 'eighth', ratio(3, 2)) +
        pitched('E', 4, 'eighth', ratio(3, 2) + '<notations><tuplet type="stop"/></notations>'),
    ],
    [
      'a grace note',
      `<note><grace/><pitch><step>B</step><octave>4</octave></pitch><type>eighth</type>${second}</note>` +
        pitched('C', 12, 'quarter'),
    ],
    [
      'a tremolo',
      pitched(
        'C',
        12,
        'half',
        second +
          ratio(2, 1) +
          '<notations><ornaments><tremolo type="start">3</tremolo></ornaments></notations>',
      ) +
        pitched(
          'E',
          12,
          'half',
          ratio(2, 1) +
            '<notations><ornaments><tremolo type="stop">3</tremolo></ornaments></notations>',
        ),
    ],
  ])('orders a verse sung only inside %s', (_name, body) => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>12</divisions></attributes>' +
        pitched('G', 12, 'quarter', lyric('one')) +
        `${body}</measure></part></score-partwise>`,
    )

    expect(mnx.global.lyrics).toEqual({ lineOrder: ['1', '2'] })
    expect(warnings).toEqual([])
  })

  test('orders a verse sung only by a later part', () => {
    const part = (id: string, verse: string) =>
      `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions></attributes>` +
      `${note('C', lyric('la', 'single', verse))}</measure></part>`
    const { mnx } = convertValid(
      `<score-partwise>${part('P1', '1')}${part('P2', '2')}</score-partwise>`,
    )

    expect(mnx.global.lyrics).toEqual({ lineOrder: ['1', '2'] })
  })
})

// MNX keys an event's lyrics by line, so two on one line collapse to one.
// Sources do write the same <lyric number="1"> twice on one note. Where the
// two differ, one is dropped and reported.
describe('one line stated twice on a note', () => {
  test('carries the first and reports the second where they differ', () => {
    const { events, warnings } = read(measure(note('C', lyric('FIRST') + lyric('SECOND'))))

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'FIRST', type: undefined }]]))
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:lyric-line'])
    expect(warnings[0]?.message).toContain('SECOND')
  })

  test('writes the first onto schema-valid MNX', () => {
    const { mnx } = convertValid(measure(note('C', lyric('FIRST') + lyric('SECOND'))))
    const event = mnx.parts[0]?.measures[0]?.sequences[0]?.content[0]

    expect(event && 'lyrics' in event ? event.lyrics?.lines : undefined).toEqual({
      '1': { text: 'FIRST' },
    })
  })

  test('carries one and says nothing where the two say the same thing', () => {
    const { events, warnings } = read(measure(note('C', lyric('same') + lyric('same'))))

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'same', type: undefined }]]))
    expect(warnings).toEqual([])
  })

  // The two texts agree, so the words are whole, but the syllabic says how
  // the syllable joins its word and only one of the two reaches the output.
  test('reports two that agree on the words and not on the syllabic', () => {
    const { warnings } = read(measure(note('C', lyric('sing', 'begin') + lyric('sing', 'end'))))

    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:lyric-line'])
  })
})

// MusicXML draws a melisma line where a <lyric> states <extend>, and nowhere
// else. MNX states the line on the syllable that starts it, and the event the
// line runs under last as its target.
describe('lyric extender lines', () => {
  const extend = (type?: string) => (type === undefined ? '<extend/>' : `<extend type="${type}"/>`)
  const sung = (text: string, extension = '', number = '1') =>
    `<lyric number="${number}"><syllabic>single</syllabic><text>${text}</text>${extension}</lyric>`
  const held = (extension: string, number = '1') => `<lyric number="${number}">${extension}</lyric>`
  const voiced = (step: string, voice: string, body = '') =>
    `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>4</duration><voice>${voice}</voice><type>quarter</type>${body}</note>`
  const twoMeasures = (first: string, second: string) =>
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>4</divisions></attributes>' +
    `${first}</measure><measure number="2">${second}</measure></part></score-partwise>`

  const events = (mnx: ReturnType<typeof convertValid>['mnx'], measure = 0, sequence = 0) =>
    (mnx.parts[0]?.measures[measure]?.sequences[sequence]?.content ?? []).flatMap((item) =>
      'type' in item && item.type !== 'event' ? [] : [item as { id: string; lyrics?: unknown }],
    )
  const lineOf = (event: { lyrics?: unknown } | undefined, line = '1') =>
    (event?.lyrics as { lines?: Record<string, { extender?: unknown }> } | undefined)?.lines?.[line]

  test('states a line that the source ends nowhere with no target', () => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', extend())) + note('D') + note('E', sung('lo'))),
    )

    expect(lineOf(events(mnx)[0])?.extender).toStrictEqual({})
    expect(lineOf(events(mnx)[2])?.extender).toBeUndefined()
    expect(warnings).toEqual([])
  })

  test('ends a line at the note whose lyric stops it', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', extend('start'))) +
          note('D') +
          note('E', held(extend('stop'))) +
          note('F', sung('lo')),
      ),
    )
    const [first, , third] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: third?.id })
    expect(warnings).toEqual([])
  })

  test('runs a line under the last note whose lyric continues it', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', extend())) +
          note('D', held(extend())) +
          note('E', held(extend('continue'))) +
          note('F', sung('lo')),
      ),
    )
    const [first, , third] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: third?.id })
    expect(warnings).toEqual([])
  })

  test('ends a line in a later measure', () => {
    const { mnx } = convertValid(
      twoMeasures(note('C', sung('la', extend('start'))), note('D', held(extend('stop')))),
    )

    expect(lineOf(events(mnx)[0])?.extender).toStrictEqual({ target: events(mnx, 1)[0]?.id })
  })

  // A rest drawn as a whole rest and lasting the measure would otherwise
  // move onto the sequence, which has no id for the line to end at.
  // It then loses the value it is drawn as, which is reported.
  test.each([
    ['', '<rest/><duration>12</duration>'],
    [' that states no duration', '<rest measure="yes"/>'],
  ])('keeps a rest%s that a line ends at as an event', (_, rested) => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions>' +
        '<time><beats>3</beats><beat-type>4</beat-type></time></attributes>' +
        note('C', sung('la', extend('start'))) +
        note('D') +
        note('E') +
        '</measure><measure number="2">' +
        `<note>${rested}<type>whole</type>${held(extend('stop'))}</note>` +
        '</measure></part></score-partwise>',
    )
    const [rest] = events(mnx, 1)

    expect(rest?.id).toBeDefined()
    expect(lineOf(events(mnx)[0])?.extender).toStrictEqual({ target: rest?.id })
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:rest-value'])
  })

  test('keeps the lines of two verses apart', () => {
    const { mnx } = convertValid(
      measure(
        note('C', sung('la', extend('start'), '1') + sung('lo', extend('start'), '2')) +
          note('D', held(extend('stop'), '2')) +
          note('E', held(extend('stop'), '1')),
      ),
    )
    const [first, second, third] = events(mnx)

    expect(lineOf(first, '1')?.extender).toStrictEqual({ target: third?.id })
    expect(lineOf(first, '2')?.extender).toStrictEqual({ target: second?.id })
  })

  test('keeps the lines of two voices apart', () => {
    const { mnx } = convertValid(
      measure(
        voiced('C', '1', sung('la', extend('start'))) +
          voiced('D', '1', held(extend('stop'))) +
          '<backup><duration>8</duration></backup>' +
          voiced('E', '2', sung('lo', extend('start'))) +
          voiced('F', '2'),
      ),
    )

    expect(lineOf(events(mnx, 0, 0)[0])?.extender).toStrictEqual({
      target: events(mnx, 0, 0)[1]?.id,
    })
    expect(lineOf(events(mnx, 0, 1)[0])?.extender).toStrictEqual({})
  })

  test('starts a line only from the syllable converted for its verse', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', extend('start')) + sung('lo', extend('start'))) +
          note('D', held(extend('stop'))),
      ),
    )
    const [first, second] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: second?.id })
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:lyric-line'])
  })

  test('starts a line from a second copy of a verse that states it', () => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la') + sung('la', extend())) + note('D', held(extend('stop')))),
    )
    const [first, second] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: second?.id })
    expect(warnings).toEqual([])
  })

  test('ends a line under its own note, where a lyric of that note stops it', () => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', extend('start')) + held(extend('stop'))) + note('D')),
    )
    const [first] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: first?.id })
    expect(warnings).toEqual([])
  })

  // Finale writes the stop of a line that ends on its own note after the
  // syllable, on that note.
  test('ends the line of a syllable at its own note while the line before it is open', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('ka', extend('start'))) +
          note('D', sung('la', extend('start')) + held(extend('stop'))) +
          note('E'),
      ),
    )
    const [first, second] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({})
    expect(lineOf(second)?.extender).toStrictEqual({ target: second?.id })
    expect(warnings).toEqual([])
  })

  test('reports a continue after the line has stopped', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', extend('start'))) +
          note('D', held(extend('stop'))) +
          note('E', held(extend('continue'))),
      ),
    )
    const [first, second] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: second?.id })
    expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'extend']])
  })

  // Dorico writes the stop of the line before a syllable as a lyric of its
  // own, ahead of the syllable. Both encodings say the same thing.
  test.each([
    ['on its own lyric', sung('lo', extend('stop'))],
    ['on a lyric ahead of it', held(extend('stop')) + sung('lo')],
  ])('ends the line before a syllable at the syllable, where a stop %s ends it', (_, third) => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', extend('start'))) + note('D') + note('E', third)),
    )
    const [first, , last] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: last?.id })
    expect(lineOf(last)).toStrictEqual({ text: 'lo' })
    expect(warnings).toEqual([])
  })

  test.each([
    ['the second copy of it on one note stops it', sung('lo') + sung('lo', extend('stop'))],
    ['both copies of it on one note stop it', sung('lo', extend('stop')).repeat(2)],
  ])('ends the line before a syllable at the syllable, where %s', (_, third) => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', extend('start'))) + note('D') + note('E', third)),
    )
    const [first, , last] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: last?.id })
    expect(lineOf(last)).toStrictEqual({ text: 'lo' })
    expect(warnings).toEqual([])
  })

  test('leaves the line a syllable starts open, where a second copy of it stops the line before', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', extend('start'))) +
          note('D') +
          note('E', sung('lo', extend('start')) + sung('lo', extend('stop'))) +
          note('F', held(extend('stop'))),
      ),
    )
    const [first, , third, fourth] = events(mnx)

    expect(lineOf(first)?.extender).toStrictEqual({ target: third?.id })
    expect(lineOf(third)?.extender).toStrictEqual({ target: fourth?.id })
    expect(warnings).toEqual([])
  })

  test('reports a stop on a syllable where no line is open before it', () => {
    const { mnx, warnings } = convertValid(measure(note('C', sung('la', extend('stop')))))

    expect(lineOf(events(mnx)[0])).toStrictEqual({ text: 'la' })
    expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'extend']])
  })

  test('starts no line at a syllable whose <extend> stops one', () => {
    const { mnx } = convertValid(
      measure(note('C', sung('la', extend('stop'))) + note('D', held(extend('continue')))),
    )

    expect(lineOf(events(mnx)[0])?.extender).toBeUndefined()
  })

  test('ends a line at the next syllable of its verse', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', extend('start'))) +
          note('D', sung('lo')) +
          note('E', held(extend('stop'))),
      ),
    )

    expect(lineOf(events(mnx)[0])?.extender).toStrictEqual({})
    expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'extend']])
  })

  test.each([['stop'], ['continue'], [undefined]])(
    'reports a line with no syllable to start it, stated as %s',
    (type) => {
      const { warnings } = convertValid(measure(note('C', held(extend(type)))))

      expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'extend']])
    },
  )

  test('reads an <extend> of a type MusicXML does not define as stating none', () => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', extend())) + note('D', held(extend('onward')))),
    )

    expect(lineOf(events(mnx)[0])?.extender).toStrictEqual({ target: events(mnx)[1]?.id })
    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['unresolved:attribute-value', 'type'],
    ])
  })

  test('states that every line is encoded, in a document with lyrics', () => {
    const { mnx } = convertValid(measure(note('C', sung('la'))))

    expect(mnx.mnx.support?.useLyricExtenders).toBe(true)
  })

  test('says nothing of lines in a document with no lyrics', () => {
    const { mnx } = convertValid(measure(note('C')))

    expect(mnx.mnx.support?.useLyricExtenders).toBeUndefined()
  })
})

// A chord is one event, and MNX states lyrics on the event. Some exporters
// write a chord's syllable on a note after the first, and a divisi sings two
// syllables on one stem.
describe('a lyric on a note of a chord', () => {
  const member = (step: string, body = '') =>
    `<note><chord/><pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>4</duration><type>quarter</type>${body}</note>`
  const linesOf = (mnx: ReturnType<typeof convertValid>['mnx']) => {
    const content = mnx.parts[0]?.measures[0]?.sequences[0]?.content ?? []
    const ids = content.map((item) => ('id' in item ? item.id : undefined))
    const first = content[0]
    return { lines: first && 'lyrics' in first ? first.lyrics?.lines : undefined, ids }
  }
  const sung = (text: string, extend = '') =>
    `<lyric number="1"><text>${text}</text>${extend}</lyric>`
  const held = (type: string) => `<lyric number="1"><extend type="${type}"/></lyric>`

  test('states the syllable on the chord', () => {
    const { events, warnings } = read(measure(note('C') + member('E', lyric('Are'))))

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'Are', type: undefined }]]))
    expect(warnings).toEqual([])
  })

  test('joins the verses its notes sing', () => {
    const { events } = read(
      measure(note('C', lyric('Are', 'single', '1')) + member('E', lyric('Am', 'single', '2'))),
    )

    expect(events[0]?.lyrics).toEqual(
      new Map([
        ['1', { text: 'Are', type: undefined }],
        ['2', { text: 'Am', type: undefined }],
      ]),
    )
  })

  test('carries one and says nothing where two notes sing the same syllable', () => {
    const { events, warnings } = read(
      measure(note('C', lyric('same')) + member('E', lyric('same'))),
    )

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'same', type: undefined }]]))
    expect(warnings).toEqual([])
  })

  test('carries the first and reports the second where two notes sing a line differently', () => {
    const { events, warnings } = read(measure(note('C', lyric('is')) + member('E', lyric('tu'))))

    expect(events[0]?.lyrics).toEqual(new Map([['1', { text: 'is', type: undefined }]]))
    expect(warnings.map((w) => [w.code, w.element, w.message])).toEqual([
      [
        'unrepresentable:lyric-line',
        'lyric',
        'A chord sings line 1 twice, as "is" and as "tu", and MNX states one lyric per ' +
          'line on an event. The first is the one converted.',
      ],
    ])
  })

  test('starts a melisma line from the syllable of a note of a chord', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C') +
          member('E', '<lyric number="1"><text>la</text><extend type="start"/></lyric>') +
          note('D', '<lyric number="1"><extend type="stop"/></lyric>'),
      ),
    )
    const { lines, ids } = linesOf(mnx)

    expect(lines).toStrictEqual({ '1': { text: 'la', extender: { target: ids[1] } } })
    expect(warnings).toEqual([])
  })

  test('ends a melisma line at a chord whose second note stops it', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', '<lyric number="1"><text>la</text><extend type="start"/></lyric>') +
          note('D') +
          member('F', '<lyric number="1"><extend type="stop"/></lyric>'),
      ),
    )
    const { lines, ids } = linesOf(mnx)

    expect(lines).toStrictEqual({ '1': { text: 'la', extender: { target: ids[1] } } })
    expect(warnings).toEqual([])
  })

  // Sibelius leaves <voice> off a note of a chord, and the note is read in
  // the chord's voice. So is the line its syllable starts.
  test('keeps a line from a note that names no voice in the voice of its chord', () => {
    const voiced = (step: string, body = '') =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
      `<duration>4</duration><voice>1</voice><type>quarter</type>${body}</note>`
    const { mnx, warnings } = convertValid(
      measure(
        voiced('C') +
          member('E', '<lyric number="1"><text>la</text><extend type="start"/></lyric>') +
          voiced('D', '<lyric number="1"><extend type="stop"/></lyric>'),
      ),
    )
    const { lines, ids } = linesOf(mnx)

    expect(lines).toStrictEqual({ '1': { text: 'la', extender: { target: ids[1] } } })
    expect(warnings).toEqual([])
  })

  test('ends the line before it in its verse with its own syllable', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', '<extend type="start"/>')) +
          note('D') +
          member('F', sung('lo')) +
          note('E', held('stop')),
      ),
    )

    expect(linesOf(mnx).lines).toStrictEqual({ '1': { text: 'la', extender: {} } })
    expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'extend']])
  })

  test('starts a line from a syllable it restates with an <extend>', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la')) +
          member('E', sung('la', '<extend type="start"/>')) +
          note('D', held('stop')),
      ),
    )
    const { lines, ids } = linesOf(mnx)

    expect(lines).toStrictEqual({ '1': { text: 'la', extender: { target: ids[1] } } })
    expect(warnings).toEqual([])
  })

  // In a divisi both singers can end the melisma under one chord.
  test('ends a line once where two notes of a chord stop it', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', '<extend type="start"/>')) +
          note('D') +
          note('E', held('stop')) +
          member('G', held('stop')),
      ),
    )
    const { lines, ids } = linesOf(mnx)

    expect(lines).toStrictEqual({ '1': { text: 'la', extender: { target: ids[2] } } })
    expect(warnings).toEqual([])
  })

  // Finale writes the <extend> on every note of the chord that starts the line.
  test('reads an <extend> restating the line its own chord starts as saying nothing new', () => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', '<extend/>')) + member('E', held('continue')) + note('D')),
    )

    expect(linesOf(mnx).lines).toStrictEqual({ '1': { text: 'la', extender: {} } })
    expect(warnings).toEqual([])
  })

  describe('a chord that sings a syllable and stops the line before it', () => {
    const chordLines = (mnx: ReturnType<typeof convertValid>['mnx']) =>
      (mnx.parts[0]?.measures[0]?.sequences[0]?.content ?? []).map((item) =>
        'lyrics' in item ? item.lyrics?.lines : undefined,
      )
    const twoOrders = (syllable: string, other: string) => [
      ['syllable first', note('E', syllable) + member('G', other)],
      ['syllable last', note('E', other) + member('G', syllable)],
    ]

    test.each(twoOrders(sung('lo'), held('stop')))(
      'ends the line before the chord at the chord, %s',
      (_, chord) => {
        const { mnx, warnings } = convertValid(
          measure(note('C', sung('la', '<extend type="start"/>')) + note('D') + chord),
        )
        const { ids } = linesOf(mnx)

        expect(chordLines(mnx)).toStrictEqual([
          { '1': { text: 'la', extender: { target: ids[2] } } },
          undefined,
          { '1': { text: 'lo' } },
        ])
        expect(warnings).toEqual([])
      },
    )

    test.each(twoOrders(sung('lo', '<extend type="stop"/>'), sung('lo')))(
      'ends the line before the chord at the chord, where a copy of the syllable stops it, %s',
      (_, chord) => {
        const { mnx, warnings } = convertValid(
          measure(note('C', sung('la', '<extend type="start"/>')) + note('D') + chord),
        )
        const { ids } = linesOf(mnx)

        expect(chordLines(mnx)).toStrictEqual([
          { '1': { text: 'la', extender: { target: ids[2] } } },
          undefined,
          { '1': { text: 'lo' } },
        ])
        expect(warnings).toEqual([])
      },
    )

    test('leaves the line before the chord open where the syllable that stops it is not converted', () => {
      const { mnx, warnings } = convertValid(
        measure(
          note('C', sung('la', '<extend type="start"/>')) +
            note('D') +
            note('E', sung('lo')) +
            member('G', sung('tu', '<extend type="stop"/>')),
        ),
      )

      expect(chordLines(mnx)[0]).toStrictEqual({ '1': { text: 'la', extender: {} } })
      expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:lyric-line'])
    })

    test.each(twoOrders(sung('lo', '<extend type="start"/>'), held('stop')))(
      'starts its own line and leaves it open, %s',
      (_, chord) => {
        const { mnx, warnings } = convertValid(
          measure(
            note('C', sung('la', '<extend type="start"/>')) +
              note('D') +
              chord +
              note('F', held('stop')),
          ),
        )
        const { ids } = linesOf(mnx)

        expect(chordLines(mnx)).toStrictEqual([
          { '1': { text: 'la', extender: { target: ids[2] } } },
          undefined,
          { '1': { text: 'lo', extender: { target: ids[3] } } },
          undefined,
        ])
        expect(warnings).toEqual([])
      },
    )

    test.each(twoOrders(sung('lo'), held('continue')))(
      'runs the line before the chord on to the chord, %s',
      (_, chord) => {
        const { mnx, warnings } = convertValid(
          measure(note('C', sung('la', '<extend type="start"/>')) + note('D') + chord),
        )
        const { ids } = linesOf(mnx)

        expect(chordLines(mnx)).toStrictEqual([
          { '1': { text: 'la', extender: { target: ids[2] } } },
          undefined,
          { '1': { text: 'lo' } },
        ])
        expect(warnings).toEqual([])
      },
    )

    test.each(twoOrders(sung('lo', '<extend type="start"/>'), held('stop')))(
      'reports the stop where no line is open before the chord, %s',
      (_, chord) => {
        const { mnx, warnings } = convertValid(measure(note('C') + chord + note('F', held('stop'))))
        const { ids } = linesOf(mnx)

        expect(chordLines(mnx)).toStrictEqual([
          undefined,
          { '1': { text: 'lo', extender: { target: ids[2] } } },
          undefined,
        ])
        expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'extend']])
      },
    )
  })

  // What each note of the chord states of the line, in both orders. The chord
  // stands between a line "la" and a note that stops a line.
  describe('gives the same lines and warnings in any order of the notes', () => {
    const start = '<extend type="start"/>'
    const stop = '<extend type="stop"/>'
    const plain = (extend: string) => `<lyric number="1">${extend}</lyric>`
    const orders = (notes: readonly string[]): string[][] =>
      notes.length < 2
        ? [[...notes]]
        : notes.flatMap((first, at) =>
            orders(notes.filter((_, index) => index !== at)).map((rest) => [first, ...rest]),
          )
    /** Where each line runs to, by the place of the event, and the warnings. */
    const read = (before: string, chord: readonly string[]) => {
      const [first = '', ...others] = chord
      const { mnx, warnings } = convertValid(
        measure(
          before +
            note('E', first) +
            others.map((body) => member('G', body)).join('') +
            note('F', held('stop')),
        ),
      )
      const content = mnx.parts[0]?.measures[0]?.sequences[0]?.content ?? []
      const { ids } = linesOf(mnx)
      return {
        lines: content.flatMap((item) => {
          const sings = 'lyrics' in item ? item.lyrics?.lines?.['1'] : undefined
          if (!sings) return []
          const target = sings.extender?.target
          const runs = target === undefined ? sings.extender && 'nowhere' : ids.indexOf(target)
          return [[sings.text, runs]]
        }),
        warnings: warnings.map((w) => [w.code, w.element]),
      }
    }
    const open = note('C', sung('la', start)) + note('D')
    const stopped = note('C', sung('la', start)) + note('D', held('stop'))
    const unclosed = ['unclosed:spanner', 'extend']

    test.each([
      [
        'a continue restates the start of a syllable',
        open,
        [sung('lo', start), held('continue')],
        [
          ['la', 'nowhere'],
          ['lo', 3],
        ],
        [],
      ],
      [
        'an <extend> of no type restates it too',
        open,
        [sung('lo', start), plain('<extend/>')],
        [
          ['la', 'nowhere'],
          ['lo', 3],
        ],
        [],
      ],
      [
        'the line before the chord keeps the target it has',
        note('C', sung('la', start)) + note('D', held('continue')),
        [sung('lo', start), held('continue')],
        [
          ['la', 1],
          ['lo', 3],
        ],
        [],
      ],
      [
        'the line before the chord has stopped',
        stopped,
        [sung('lo', start), held('continue')],
        [
          ['la', 1],
          ['lo', 3],
        ],
        [],
      ],
      [
        'a copy of the syllable starts the line',
        open,
        [sung('lo'), held('continue'), sung('lo', '<extend/>')],
        [
          ['la', 'nowhere'],
          ['lo', 3],
        ],
        [],
      ],
      [
        'a stop ends the line before the chord, and a continue restates the start',
        open,
        [sung('lo', start), held('continue'), held('stop')],
        [
          ['la', 2],
          ['lo', 3],
        ],
        [],
      ],
      [
        'a stop after a copy of the syllable ends the line another copy starts',
        open,
        [sung('lo', start), sung('lo') + plain(stop)],
        [
          ['la', 'nowhere'],
          ['lo', 2],
        ],
        [unclosed],
      ],
      [
        'a copy of the syllable on the note of a continue before it starts the line',
        open,
        [sung('lo', start), held('continue') + sung('lo', start)],
        [
          ['la', 2],
          ['lo', 3],
        ],
        [],
      ],
      [
        'a syllable that starts no line leaves the line before the chord stopped',
        stopped,
        [sung('lo'), held('continue')],
        [
          ['la', 1],
          ['lo', undefined],
        ],
        [unclosed, unclosed],
      ],
      ['no note sings a syllable', open, [held('continue'), held('stop')], [['la', 2]], [unclosed]],
    ])('where %s', (_, before, chord, lines, warnings) => {
      for (const order of orders(chord)) {
        expect(read(before, order), order.join(' | ')).toEqual({ lines, warnings })
      }
    })
  })

  // The order of the lyrics on one note is the source's.
  test('runs the line before a note on to it where a continue stands ahead of its syllable', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', '<extend type="start"/>')) +
          note('D', held('continue') + sung('lo', '<extend type="start"/>')),
      ),
    )
    const { lines, ids } = linesOf(mnx)

    expect(lines).toStrictEqual({ '1': { text: 'la', extender: { target: ids[1] } } })
    expect(warnings).toEqual([])
  })

  test('reports a stop after a syllable that starts no line', () => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', '<extend/>')) + note('D', sung('lo') + held('stop'))),
    )

    expect(linesOf(mnx).lines).toStrictEqual({ '1': { text: 'la', extender: {} } })
    expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'extend']])
  })

  test('restates the start of a line where the note of the <extend> sings another syllable', () => {
    const { mnx, warnings } = convertValid(
      measure(
        note('C', sung('la', '<extend/>')) +
          note('D', sung('lo', '<extend/>')) +
          member('F', held('continue') + sung('tu', '<extend/>')),
      ),
    )

    expect(linesOf(mnx).lines).toStrictEqual({ '1': { text: 'la', extender: {} } })
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:lyric-line'])
  })

  test('reads an <extend> between a syllable and its copy on one note as restating the start', () => {
    const { mnx, warnings } = convertValid(
      measure(note('C', sung('la', '<extend/>') + held('continue') + sung('la')) + note('D')),
    )

    expect(linesOf(mnx).lines).toStrictEqual({ '1': { text: 'la', extender: {} } })
    expect(warnings).toEqual([])
  })

  test('reports a line that no syllable starts on the last note of a part', () => {
    const { warnings } = convertValid(
      measure(note('C') + note('D', held('continue')) + member('F', held('continue'))),
    )

    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual([
      ['unclosed:spanner', 'extend', 1],
      ['unclosed:spanner', 'extend', 1],
    ])
  })

  test('states the syllable on a grace chord', () => {
    const grace = (step: string, chord = '') =>
      `<note><grace/>${chord}<pitch><step>${step}</step><octave>4</octave></pitch>` +
      `<type>eighth</type>${chord ? sung('la') : ''}</note>`
    const warnings = new WarningCollector()
    const score = readValid(measure(grace('C') + grace('E', '<chord/>') + note('D')), warnings)
    const group = score.parts[0]?.measures[0]?.sequences[0]?.content[0]
    const graceNote = group?.kind === 'grace' ? group.content[0] : undefined

    expect(graceNote?.kind === 'event' ? graceNote.lyrics : undefined).toEqual(
      new Map([['1', { text: 'la', type: undefined }]]),
    )
    expect(warnings.list()).toEqual([])
  })
})
