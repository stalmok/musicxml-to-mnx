// MusicXML's <notehead> names the shape a note is drawn with. MNX states a
// notehead shape and, where the source names one, a SMuFL glyph.

import { convertValid } from '../../tests/support/convert.js'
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

  test('reads an empty SMuFL name as naming no glyph', () => {
    const shaped = convert(note('<notehead smufl="">x</notehead>'))
    const unshaped = convert(note('<notehead smufl="">other</notehead>'))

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

  test('reports a notehead MusicXML does not define', () => {
    const { events, warnings } = convert(note('<notehead>wobbly</notehead>'))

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

  test('reports filled on a note that writes no note value to check it against', () => {
    const { warnings } = convert(
      note('<notehead filled="yes">normal</notehead>').replace('<type>quarter</type>', ''),
    )

    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unrepresentable:attribute', attribute: 'filled' },
    ])
  })
})

describe('what a notehead states beyond its shape', () => {
  test.each(['parentheses="yes"', 'color="#FF0000"'])('reports %s', (written) => {
    const { events, warnings } = convert(note(`<notehead ${written}>normal</notehead>`))

    expect(events[0]?.notes?.[0]?.notehead).toStrictEqual({ shape: 'oval' })
    expect(warnings.map(({ code, attribute }) => ({ code, attribute }))).toEqual([
      { code: 'unrepresentable:attribute', attribute: written.split('=')[0] },
    ])
  })
})
