// The color a key signature and a clef are drawn in, which MNX states on each.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../tests/support/convert.js'
import { score } from '../../tests/support/musicxml.js'

const NOTE =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
  '<voice>1</voice><type>whole</type></note>'
const HALF = NOTE.replace('<duration>4', '<duration>2').replace('whole', 'half')

function key(color?: string, fifths = 1, number = ''): string {
  const drawn = color === undefined ? '' : ` color="${color}"`
  return `<key${number}${drawn}><fifths>${String(fifths)}</fifths></key>`
}
const attributes = (...body: string[]) =>
  `<attributes><divisions>1</divisions>${body.join('')}</attributes>`

/** Converts one part per argument, each a list of measures. */
function convert(...parts: string[][]) {
  const { mnx, warnings } = convertValid(
    score(
      parts
        .map(
          (measures, part) =>
            `<part id="P${String(part + 1)}">` +
            measures
              .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
              .join('') +
            '</part>',
        )
        .join(''),
    ),
  )
  return {
    keys: mnx.global.measures.map((measure) => measure.key),
    clefs: mnx.parts[0]?.measures.map((measure) => measure.clefs) ?? [],
    lost: warnings.map((w) => [w.code, w.element, w.attribute, w.context.part]),
  }
}

describe('the color of a key signature', () => {
  test('is converted', () => {
    const { keys, lost } = convert([attributes(key('#FF0000')) + NOTE])

    expect(keys).toEqual([{ fifths: 1, color: '#FF0000' }])
    expect(lost).toEqual([])
  })

  test('is left out where the source states none', () => {
    expect(convert([attributes(key()) + NOTE]).keys).toEqual([{ fifths: 1 }])
  })

  test('goes with a key a transposing part writes', () => {
    const transpose = '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>'

    expect(convert([attributes(key('#FF0000'), transpose) + NOTE]).keys).toEqual([
      { fifths: -1, color: '#FF0000' },
    ])
  })

  test('goes with a key stated at the end of the measure before', () => {
    const { keys, lost } = convert([attributes() + NOTE + attributes(key('#FF0000')), NOTE])

    expect(keys).toEqual([undefined, { fifths: 1, color: '#FF0000' }])
    expect(lost).toEqual([])
  })

  test('is the first part’s where two parts state two', () => {
    const { keys, lost } = convert(
      [attributes(key('#FF0000')) + NOTE],
      [attributes(key('#00FF00')) + NOTE],
    )

    expect(keys).toEqual([{ fifths: 1, color: '#FF0000' }])
    expect(lost).toEqual([['unrepresentable:attribute', 'key', 'color', 'P2']])
  })

  test('is not reported where the parts state one', () => {
    const part = [attributes(key('#FF0000')) + NOTE]

    expect(convert(part, part).lost).toEqual([])
  })

  test('is the first staff’s where two staves state two', () => {
    const staves = attributes(
      key('#FF0000', 1, ' number="1"'),
      key('#00FF00', 1, ' number="2"'),
      '<staves>2</staves>',
    )
    const { keys, lost } = convert([staves + NOTE])

    expect(keys).toEqual([{ fifths: 1, color: '#FF0000' }])
    expect(lost).toEqual([['unrepresentable:attribute', 'key', 'color', 'P1']])
  })

  test('is reported once where the staves are in different keys', () => {
    const staves = attributes(
      key('#FF0000', 1, ' number="1"'),
      key('#00FF00', 2, ' number="2"'),
      '<staves>2</staves>',
    )

    expect(convert([staves + NOTE]).lost.map(([code]) => code)).toEqual([
      'unrepresentable:per-staff-key',
    ])
  })

  test('is the first’s where the measure states the key twice', () => {
    const { keys, lost } = convert([attributes(key('#FF0000')) + attributes(key('#00FF00')) + NOTE])

    expect(keys).toEqual([{ fifths: 1, color: '#FF0000' }])
    expect(lost).toEqual([['inconsistent:key', 'key', undefined, 'P1']])
  })
})

describe('the color of a clef', () => {
  const clef = (sign: string, color: string) =>
    `<clef color="${color}"><sign>${sign}</sign><line>2</line></clef>`

  // The schema states a clef's color in lower case.
  test('is converted', () => {
    const { clefs, lost } = convert([attributes(clef('G', '#FF00AA')) + NOTE])

    expect(clefs).toEqual([[{ clef: { sign: 'G', staffPosition: -2, color: '#ff00aa' } }]])
    expect(lost).toEqual([])
  })

  test('is converted on a percussion clef', () => {
    expect(convert([attributes(clef('percussion', '#FF0000')) + NOTE]).clefs).toEqual([
      [{ clef: { sign: 'P', staffPosition: -2, color: '#ff0000' } }],
    ])
  })

  test('goes with the clef MNX has no sign for', () => {
    expect(convert([attributes(clef('TAB', '#FF0000')) + NOTE]).lost).toEqual([
      ['unrepresentable:clef-sign', 'clef', undefined, 'P1'],
    ])
  })

  test('tells two clefs at one point apart', () => {
    const { clefs, lost } = convert([
      HALF + attributes(clef('G', '#FF0000')) + attributes(clef('G', '#00FF00')) + HALF,
    ])

    expect(clefs[0]?.map(({ clef: { color } }) => color)).toEqual(['#00ff00'])
    expect(lost.map(([code]) => code)).toContain('unrepresentable:clef')
  })
})
