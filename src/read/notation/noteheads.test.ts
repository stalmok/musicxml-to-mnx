// MusicXML's <notehead> names the shape a note is drawn with. MNX states a
// notehead shape and, where the source names one, a SMuFL glyph.

import { convertValid } from '../../../tests/support/convert.js'
import { describe, expect, test } from 'vitest'

const DURATION: Readonly<Record<string, number>> = { eighth: 1, quarter: 2, half: 4, whole: 8 }

function note(notehead: string, type = 'quarter'): string {
  return (
    '<note><pitch><step>C</step><octave>5</octave></pitch>' +
    `<duration>${String(DURATION[type])}</duration><type>${type}</type>${notehead}</note>`
  )
}

function struck(notehead: string): string {
  return (
    '<note><unpitched><display-step>G</display-step><display-octave>5</display-octave>' +
    `</unpitched><duration>2</duration><type>quarter</type>${notehead}</note>`
  )
}

function score(body: string, attributes = '<divisions>2</divisions>'): string {
  return (
    '<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part>' +
    `</part-list><part id="P1"><measure number="1"><attributes>${attributes}</attributes>` +
    `${body}</measure></part></score-partwise>`
  )
}

function convert(body: string, attributes?: string) {
  const { mnx, warnings } = convertValid(score(body, attributes))
  const content = mnx.parts[0]?.measures?.[0]?.sequences[0]?.content ?? []
  const events = content.flatMap((item) =>
    item.type === undefined || item.type === 'event' ? [item] : [],
  )
  return { events, warnings }
}

const PERCUSSION = '<divisions>2</divisions><clef><sign>percussion</sign></clef>'

describe('a notehead shape', () => {
  test.each([
    ['normal', 'oval'],
    ['x', 'x'],
    ['diamond', 'diamond'],
    ['triangle', 'triangle'],
    ['inverted triangle', 'triangleDown'],
    ['slash', 'slash'],
    ['cross', 'plus'],
    ['circle-x', 'circleX'],
    ['circled', 'circled'],
    ['slashed', 'slashed'],
    ['back slashed', 'backSlashed'],
    ['square', 'square'],
  ])('converts <notehead>%s</notehead> to the %s shape', (source, shape) => {
    const { events, warnings } = convert(note(`<notehead>${source}</notehead>`))

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape })
    expect(warnings).toEqual([])
  })

  test('leaves a note with no <notehead> without a notehead', () => {
    const { events } = convert(note(''))

    expect(events[0]?.notes?.[0]).not.toHaveProperty('notehead')
  })

  test('reads each note of a chord on its own', () => {
    const { events } = convert(
      note('<notehead>diamond</notehead>') +
        note('').replace('<pitch>', '<chord/><pitch>').replace('C</step>', 'E</step>'),
    )

    expect(events[0]?.notes?.map((one) => one.notehead)).toStrictEqual([
      { shape: 'diamond' },
      undefined,
    ])
  })

  test('converts the notehead of a note struck on a kit', () => {
    const { events, warnings } = convert(struck('<notehead>x</notehead>'), PERCUSSION)

    expect(events[0]?.kitNotes?.[0]?.notehead).toStrictEqual({ shape: 'x' })
    expect(warnings).toEqual([])
  })

  test('converts the notehead of a grace note', () => {
    const { mnx } = convertValid(
      score(
        '<note><grace slash="yes"/><pitch><step>D</step><octave>5</octave></pitch>' +
          '<type>eighth</type><notehead>slash</notehead></note>' +
          note(''),
      ),
    )
    const grace = mnx.parts[0]?.measures?.[0]?.sequences[0]?.content[0]

    expect(grace?.type === 'grace' && grace.content[0]?.notes?.[0]?.notehead).toStrictEqual({
      shape: 'slash',
    })
  })
})

describe('a SMuFL notehead', () => {
  test('converts an other notehead with a SMuFL name to a custom glyph', () => {
    const { events, warnings } = convert(
      note('<notehead smufl="noteheadDoubleWholeSquare">other</notehead>'),
    )

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({
      shape: 'custom',
      glyph: 'noteheadDoubleWholeSquare',
    })
    expect(warnings).toEqual([])
  })

  test('keeps the shape and adds the glyph where the source names both', () => {
    const { events } = convert(note('<notehead smufl="noteheadXOrnate">x</notehead>'))

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({
      shape: 'x',
      glyph: 'noteheadXOrnate',
    })
  })

  test('draws a head MNX has no shape for with the glyph the source names', () => {
    const { events, warnings } = convert(
      note('<notehead smufl="noteheadClusterSquareBlack">cluster</notehead>'),
    )

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({
      shape: 'custom',
      glyph: 'noteheadClusterSquareBlack',
    })
    expect(warnings).toEqual([])
  })

  test.each(['', '  '])('reads a SMuFL name of "%s" as naming no glyph', (smufl) => {
    const shaped = convert(note(`<notehead smufl="${smufl}">x</notehead>`))
    const unshaped = convert(note(`<notehead smufl="${smufl}">other</notehead>`))

    expect(shaped.events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape: 'x' })
    expect(unshaped.warnings.map(({ code }) => code)).toEqual(['unrepresentable:notehead'])
  })
})

describe('a notehead MNX has no shape for', () => {
  test.each([
    'do',
    're',
    'mi',
    'fa',
    'fa up',
    'so',
    'la',
    'ti',
    'arrow down',
    'arrow up',
    'circle dot',
    'left triangle',
    'rectangle',
    'cluster',
    'none',
    'other',
  ])('reports <notehead>%s</notehead> and draws the note plainly', (source) => {
    const { events, warnings } = convert(note(`<notehead>${source}</notehead>`))

    expect(events[0]?.notes?.[0]).not.toHaveProperty('notehead')
    expect(warnings.map(({ code, element }) => ({ code, element }))).toEqual([
      { code: 'unrepresentable:notehead', element: 'notehead' },
    ])
    expect(warnings[0]?.message).toBe(
      `A notehead drawn as "${source}" cannot be expressed in MNX, which has no shape for it. ` +
        'The note is drawn with the head its note value calls for.',
    )
  })

  test('reports a notehead MusicXML does not define once, with what it states', () => {
    const { events, warnings } = convert(
      note('<notehead filled="no" parentheses="yes">wobbly</notehead>'),
    )

    expect(events[0]?.notes?.[0]).not.toHaveProperty('notehead')
    expect(warnings.map(({ code }) => code)).toEqual(['unresolved:element-value'])
  })
})

// MNX picks a filled or an open head from the note value it draws. MusicXML
// fills the heads of a quarter note and shorter, unless filled says otherwise.
describe('a filled or open notehead', () => {
  test.each([
    ['yes', 'quarter'],
    ['yes', 'eighth'],
    ['no', 'half'],
    ['no', 'whole'],
  ])('accepts filled="%s" on a %s note, which draws as MNX draws it', (filled, type) => {
    const { events, warnings } = convert(
      note(`<notehead filled="${filled}">diamond</notehead>`, type),
    )

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape: 'diamond' })
    expect(warnings).toEqual([])
  })

  test.each([
    ['no', 'quarter'],
    ['yes', 'half'],
  ])('reports filled="%s" on a %s note, which MNX cannot draw', (filled, type) => {
    const { events, warnings } = convert(
      note(`<notehead filled="${filled}">normal</notehead>`, type),
    )

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape: 'oval' })
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unrepresentable:attribute', attribute: 'filled' },
    ])
  })

  // In divisions of 1/256 of a quarter, a 1024th lasts one.
  test.each([
    ['maxima', 'no', 8192],
    ['long', 'no', 4096],
    ['breve', 'no', 2048],
    ['whole', 'no', 1024],
    ['half', 'no', 512],
    ['quarter', 'yes', 256],
    ['eighth', 'yes', 128],
    ['16th', 'yes', 64],
    ['32nd', 'yes', 32],
    ['64th', 'yes', 16],
    ['128th', 'yes', 8],
    ['256th', 'yes', 4],
    ['512th', 'yes', 2],
    ['1024th', 'yes', 1],
  ])('draws a %s note with filled="%s" as MNX draws it', (type, filled, duration) => {
    const { warnings } = convert(
      '<note><pitch><step>C</step><octave>5</octave></pitch>' +
        `<duration>${String(duration)}</duration><type>${type}</type>` +
        `<notehead filled="${filled}">diamond</notehead></note>`,
      '<divisions>256</divisions>',
    )

    expect(warnings).toEqual([])
  })

  test('checks filled against the value a note with no <type> is drawn as', () => {
    const { warnings } = convert(
      note('<notehead filled="yes">normal</notehead>').replace('<type>quarter</type>', ''),
    )

    expect(warnings).toEqual([])
  })

  test('checks filled on a chord member against the value of the chord it joins', () => {
    const member = (filled: string) =>
      '<note><chord/><pitch><step>E</step><octave>5</octave></pitch><duration>2</duration>' +
      `<type>half</type><notehead filled="${filled}">diamond</notehead></note>`
    const open = convert(note('') + member('no'))
    const filled = convert(note('') + member('yes'))

    expect(open.warnings.map(({ code, attribute }) => ({ code, attribute }))).toContainEqual({
      code: 'unrepresentable:attribute',
      attribute: 'filled',
    })
    expect(filled.warnings.filter(({ attribute }) => attribute === 'filled')).toEqual([])
  })
})

// Each note of a two-note tremolo is written with the value of the pair. Where
// the tremolo has one end, its note is converted with half that value.
describe('a filled or open notehead in a two-note tremolo', () => {
  const end = (type: string, notehead = '', { sounds = '', chord = '' } = {}) =>
    `<note>${chord}${sounds || '<pitch><step>C</step><octave>5</octave></pitch>'}` +
    '<duration>2</duration><type>half</type><time-modification><actual-notes>2</actual-notes>' +
    `<normal-notes>1</normal-notes></time-modification>${notehead}` +
    (type === ''
      ? ''
      : `<notations><ornaments><tremolo type="${type}">3</tremolo></ornaments></notations>`) +
    '</note>'
  const head = (filled: string, more = '') =>
    `<notehead filled="${filled}"${more}>normal</notehead>`
  const E5 = '<pitch><step>E</step><octave>5</octave></pitch>'
  const HALVED = 'unclosed:tremolo'
  const LOST = 'unrepresentable:attribute filled'
  const lost = (body: string, attributes?: string) =>
    convert(body, attributes).warnings.map(({ code, attribute }) =>
      attribute === undefined ? code : `${code} ${attribute}`,
    )

  test.each([
    ['not stopped by the note after it', (notes: string) => notes + note(''), 'start'],
    ['open at the barline', (notes: string) => notes, 'start'],
    ['stopped where none is open', (notes: string) => notes + note(''), 'stop'],
  ])('is compared with half the value where the tremolo is %s', (_case, inMeasure, type) => {
    const { events, warnings } = convert(inMeasure(end(type, head('no'))))

    expect(events[0]?.duration).toEqual({ base: 'quarter' })
    expect(warnings.map(({ code, element, attribute }) => [code, element, attribute])).toEqual(
      expect.arrayContaining([
        ['unrepresentable:attribute', 'notehead', 'filled'],
        [HALVED, 'tremolo', undefined],
      ]),
    )
    expect(warnings).toHaveLength(2)
    expect(lost(inMeasure(end(type, head('yes'))))).toEqual([HALVED])
  })

  test('is reported in the words any lost fill is reported in', () => {
    const [plain] = convert(note(head('no'))).warnings
    const [halved] = convert(end('start', head('no'))).warnings

    expect(halved).toEqual(plain)
  })

  test('is compared with half the value on each note of a chord', () => {
    const chord = (type: string) =>
      end(type, head('no')) + end('', head('no'), { sounds: E5, chord: '<chord/>' })

    expect(lost(chord('start')).sort()).toEqual([HALVED, LOST, LOST])
    expect(lost(chord('stop')).sort()).toEqual([HALVED, LOST, LOST])
  })

  test('says nothing of a later note of a chord that is filled as half the value is', () => {
    const chord = end('start') + end('', head('yes'), { sounds: E5, chord: '<chord/>' })

    expect(lost(chord)).toEqual([HALVED])
  })

  test('says nothing of a notehead that states no fill', () => {
    expect(lost(end('start', '<notehead>x</notehead>'))).toEqual([HALVED])
  })

  test('is compared with half the value on a kit note', () => {
    const sounds =
      '<unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched>'

    expect(lost(end('start', head('no'), { sounds }), PERCUSSION).sort()).toEqual([HALVED, LOST])
  })

  test('is compared with the written value where the tremolo has both its ends', () => {
    expect(lost(end('start', head('no')) + end('stop', head('no')))).toEqual([])
    expect(lost(end('start', head('yes')) + end('stop', head('yes')))).toEqual([LOST, LOST])
  })

  test('is compared with its own value on a grace note between the two ends', () => {
    const grace = (filled: string) => `<note><grace/>${E5}<type>half</type>${head(filled)}</note>`

    expect(lost(end('start') + grace('yes') + note(''))).toContain(LOST)
    expect(lost(end('start') + grace('no') + note(''))).not.toContain(LOST)
  })

  test('is not compared where a SMuFL glyph draws the fill', () => {
    expect(lost(end('start', head('no', ' smufl="noteheadHalf"')))).toEqual([HALVED])
  })

  test('is not compared where the notehead is reported whole', () => {
    const cluster = '<notehead filled="no">cluster</notehead>'

    expect(lost(end('start', cluster)).sort()).toEqual([HALVED, 'unrepresentable:notehead'])
  })

  test('is not compared on a hidden rest, which draws none', () => {
    const rest = end('start', head('no'), { sounds: '<rest/>' }).replace(
      '<note>',
      '<note print-object="no">',
    )

    expect(lost(rest)).not.toContain(LOST)
  })
})

describe('what a notehead states beyond its shape', () => {
  test('reports its color', () => {
    const { events, warnings } = convert(note('<notehead color="#FF0000">normal</notehead>'))

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape: 'oval' })
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unrepresentable:attribute', attribute: 'color' },
    ])
  })
})

describe('a notehead the source draws nothing more with', () => {
  test('accepts parentheses="no"', () => {
    const { events, warnings } = convert(note('<notehead parentheses="no">x</notehead>'))

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape: 'x' })
    expect(warnings).toEqual([])
  })

  test('accepts any filled with a SMuFL glyph, which draws its own fill', () => {
    const { events, warnings } = convert(
      note('<notehead filled="yes" smufl="noteheadBlack">other</notehead>', 'half'),
    )

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({
      shape: 'custom',
      glyph: 'noteheadBlack',
    })
    expect(warnings).toEqual([])
  })
})

describe('a notehead on a rest', () => {
  test('is reported, since an MNX rest has no notehead', () => {
    const { warnings } = convert(
      '<note><rest/><duration>2</duration><type>quarter</type><notehead>x</notehead></note>',
    )

    expect(warnings.map(({ code, element }) => ({ code, element }))).toEqual([
      { code: 'unrepresentable:notehead', element: 'notehead' },
    ])
    expect(warnings[0]?.message).toBe(
      'A rest drawn with a <notehead> cannot be expressed in MNX, whose rests have no notehead.',
    )
  })
})

const PARENTHESES = { enclosure: { symbol: 'parentheses' } }

// MNX encloses a note or a rest whatever head it draws.
describe('parentheses around a notehead', () => {
  test('enclose a note', () => {
    const { events, warnings } = convert(
      note('<notehead parentheses="yes">normal</notehead>') + note(''),
    )

    expect(events[0]?.notes?.[0]).toMatchObject({
      markings: PARENTHESES,
      notehead: { shape: 'oval' },
    })
    expect(events[1]?.notes?.[0]).not.toHaveProperty('markings')
    expect(warnings).toEqual([])
  })

  test('enclose only the note of a chord that states them', () => {
    const { events, warnings } = convert(
      note('') +
        note('<notehead parentheses="yes">normal</notehead>')
          .replace('<note>', '<note><chord/>')
          .replace('<step>C', '<step>E'),
    )

    expect(events[0]?.notes?.map(({ markings }) => markings)).toStrictEqual([
      undefined,
      PARENTHESES,
    ])
    expect(warnings).toEqual([])
  })

  test('sit beside a slide on one note', () => {
    const { events, warnings } = convert(
      note(
        '<notehead parentheses="yes">normal</notehead>' +
          '<notations><articulations><scoop/></articulations></notations>',
      ),
    )

    expect(events[0]?.notes?.[0]?.markings).toStrictEqual({
      ...PARENTHESES,
      slideIn: { type: 'scoop' },
    })
    expect(warnings).toEqual([])
  })

  test('enclose a note struck on a kit', () => {
    const { events, warnings } = convert(
      struck('<notehead parentheses="yes">x</notehead>'),
      PERCUSSION,
    )

    expect(events[0]?.kitNotes?.[0]).toMatchObject({
      markings: PARENTHESES,
      notehead: { shape: 'x' },
    })
    expect(warnings).toEqual([])
  })

  test('enclose a note whose head MNX lacks', () => {
    const { events, warnings } = convert(note('<notehead parentheses="yes">arrow up</notehead>'))

    expect(events[0]?.notes?.[0]?.markings).toStrictEqual(PARENTHESES)
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unrepresentable:notehead', attribute: undefined },
    ])
  })

  test('are reported and not converted where they are neither yes nor no', () => {
    const { events, warnings } = convert(note('<notehead parentheses="maybe">normal</notehead>'))

    expect(events[0]?.notes?.[0]).not.toHaveProperty('markings')
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unresolved:attribute-value', attribute: 'parentheses' },
    ])
  })
})

describe('parentheses around a rest', () => {
  const HEAD = '<notehead parentheses="yes">normal</notehead>'

  function rest(duration: number, type: string, notehead = HEAD, attributes = ''): string {
    return (
      `<note><rest${attributes}/><duration>${String(duration)}</duration>` +
      `${type && `<type>${type}</type>`}${notehead}</note>`
    )
  }

  function sequences(body: string, attributes?: string) {
    const { mnx, warnings } = convertValid(score(body, attributes))
    return { sequences: mnx.parts[0]?.measures?.[0]?.sequences ?? [], warnings }
  }

  test('enclose a rest beside notes', () => {
    const { events, warnings } = convert(rest(2, 'quarter') + note(''))

    expect(events[0]?.rest).toStrictEqual({ markings: PARENTHESES })
    expect(warnings.map(({ code }) => code)).toEqual(['unrepresentable:notehead'])
  })

  test.each([
    ['with no written value', '', {}],
    ['drawn as a whole rest', 'whole', { visualDuration: { base: 'whole' } }],
  ])('enclose a measure rest %s', (_, type, drawn) => {
    const { sequences: found, warnings } = sequences(
      rest(6, type, HEAD, ' measure="yes"'),
      '<divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time>',
    )

    expect(found[0]?.fullMeasure).toStrictEqual({
      ...drawn,
      markings: PARENTHESES,
    })
    expect(warnings.map(({ code }) => code)).toEqual(['unrepresentable:notehead'])
  })

  test('enclose a measure rest written as an event beside a grace note', () => {
    const { events } = convert(
      '<note><grace/><pitch><step>C</step><octave>5</octave></pitch><type>eighth</type></note>' +
        rest(8, '', HEAD, ' measure="yes"'),
      '<divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time>',
    )

    expect(events[0]?.rest).toStrictEqual({ markings: PARENTHESES })
  })

  test('are reported with a redundant rest that is dropped', () => {
    const { sequences: found, warnings } = sequences(
      rest(8, '', '', ' measure="yes"') +
        '<backup><duration>8</duration></backup>' +
        rest(2, 'quarter'),
      '<divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time>',
    )

    expect(found[0]?.fullMeasure).not.toHaveProperty('markings')
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'redundant:rest', attribute: undefined },
      { code: 'unrepresentable:notehead', attribute: undefined },
      { code: 'redundant:rest', attribute: 'parentheses' },
    ])
    expect(warnings[2]?.message).toBe(
      'The parentheses around a rest written over a rest that already fills the measure are ' +
        'not converted.',
    )
  })

  test('lose nothing around a hidden redundant rest', () => {
    const { warnings } = sequences(
      rest(8, '', '', ' measure="yes"') +
        '<backup><duration>8</duration></backup>' +
        rest(2, 'quarter').replace('<note>', '<note print-object="no">'),
      '<divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time>',
    )

    expect(warnings.map(({ attribute }) => attribute)).not.toContain('parentheses')
  })
})

describe('a notehead MusicXML does not define, with a SMuFL name', () => {
  test('keeps its parentheses', () => {
    const { events, warnings } = convert(
      note('<notehead smufl="noteheadX" parentheses="yes">wobbly</notehead>'),
    )

    expect(events[0]?.notes?.[0]?.markings).toStrictEqual(PARENTHESES)
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unresolved:element-value', attribute: undefined },
    ])
  })

  test('reports its color apart from its name', () => {
    const { warnings } = convert(
      note('<notehead smufl="noteheadX" color="#FF0000">wobbly</notehead>'),
    )

    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unresolved:element-value', attribute: undefined },
      { code: 'unrepresentable:attribute', attribute: 'color' },
    ])
  })

  test('is drawn with the glyph it names, and reported', () => {
    const { events, warnings } = convert(note('<notehead smufl="noteheadX">wobbly</notehead>'))

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape: 'custom', glyph: 'noteheadX' })
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unresolved:element-value', attribute: undefined },
    ])
    expect(warnings[0]?.message).toBe(
      'A <notehead> of "wobbly" is not one MusicXML defines, and the note is drawn with the ' +
        'SMuFL glyph it names.',
    )
  })
})
