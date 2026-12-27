// The color of a grace group. MusicXML states a color on each note, and MNX
// states one on the group, for everything in it.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { measure } from '../../../tests/support/musicxml.js'

const QUARTER =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>' +
  '<type>quarter</type></note>'
const RED = 'color="#FF0000"'

const grace = (attributes: string, inner = '<grace/>', step = 'D') =>
  `<note ${attributes}>${inner}<pitch><step>${step}</step><octave>4</octave></pitch>` +
  '<type>eighth</type></note>'
const member = (attributes: string, step: string) => grace(attributes, '<grace/><chord/>', step)

function convert(...bodies: string[]) {
  const { mnx, warnings } = convertValid(
    measure(`<attributes><divisions>1</divisions></attributes>${bodies.join('')}`),
  )
  const content = mnx.parts[0]?.measures[0]?.sequences[0]?.content ?? []
  return {
    colors: content.flatMap((item) => (item.type === 'grace' ? [item.color] : [])),
    warnings: warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure]),
  }
}
const LOST = ['unrepresentable:attribute', 'note', 'color', 1]

describe('the color of a grace group', () => {
  test.each([
    ['one note', [grace(RED)]],
    ['every note, in either letter case', [grace(RED), grace('color="#ff0000"')]],
    ['every note of a chord', [grace(RED), member(RED, 'F')]],
  ])('is the color of %s', (_, notes) => {
    expect(convert(...notes, QUARTER)).toEqual({ colors: ['#ff0000'], warnings: [] })
  })

  test.each([
    ['a note states another', [grace(RED), grace('color="#00FF00"')], 2],
    ['a note states none', [grace(''), grace(RED)], 1],
    ['a chord member states none', [grace(RED), member('', 'F')], 1],
    ['only a chord member states one', [grace(''), member(RED, 'F')], 1],
  ])('is reported where %s', (_, notes, count) => {
    expect(convert(...notes, QUARTER)).toEqual({
      colors: [undefined],
      warnings: Array.from({ length: count }, () => LOST),
    })
  })

  test("is each group's own", () => {
    expect(
      convert(grace(RED), QUARTER, grace('color="#0000FF"'), QUARTER, grace(''), QUARTER),
    ).toEqual({ colors: ['#ff0000', '#0000ff', undefined], warnings: [] })
  })

  test('is read inside a tuplet', () => {
    const third = (inner: string) =>
      '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>' +
      '<type>eighth</type><time-modification><actual-notes>3</actual-notes>' +
      `<normal-notes>2</normal-notes></time-modification><notations>${inner}</notations></note>`
    const { mnx, warnings } = convertValid(
      measure(
        '<attributes><divisions>3</divisions></attributes>' +
          third('<tuplet type="start"/>') +
          grace(RED) +
          third('') +
          third('<tuplet type="stop"/>'),
      ),
    )

    expect(JSON.stringify(mnx.parts[0]?.measures[0]?.sequences)).toContain('"color":"#ff0000"')
    expect(warnings).toEqual([])
  })

  // The note the chord opened with decides that the whole chord is grace notes.
  test('counts a chord member that states no <grace>', () => {
    const full = member(RED, 'F')
      .replace('<grace/>', '')
      .replace('<type>', '<duration>1</duration><type>')
    const { colors, warnings } = convert(grace(RED), full, QUARTER)

    expect(colors).toEqual(['#ff0000'])
    expect(warnings.map(([code]) => code)).toEqual(['inconsistent:grace'])
  })

  test('is not read from a grace note that joins a full note', () => {
    expect(convert(QUARTER, member(RED, 'F')).warnings).toEqual([
      LOST,
      ['inconsistent:grace', 'chord', undefined, 1],
    ])
  })
})
