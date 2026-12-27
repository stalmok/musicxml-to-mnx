// The name a part or a group is drawn with. MusicXML states a plain name, and
// a <...-display> beside it where the drawn one differs.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { NOTE, score } from '../../../tests/support/musicxml.js'

const PART = `<part id="P1"><measure number="1">${NOTE}</measure></part>`

function convert(partList: string) {
  const { mnx, warnings } = convertValid(score(`<part-list>${partList}</part-list>${PART}`))
  const [group] = mnx.layouts?.[0]?.content ?? []
  return {
    name: mnx.parts[0]?.name,
    shortName: mnx.parts[0]?.shortName,
    label: group?.type === 'group' ? group.label : undefined,
    lost: warnings.map((w) => [w.code, w.element, w.attribute]),
  }
}
const part = (body: string) => convert(`<score-part id="P1">${body}</score-part>`)
const drawn = (body: string, attributes = '') =>
  part(
    `<part-name>Clarinet in Bb</part-name><part-name-display${attributes}>${body}</part-name-display>`,
  )
const text = (body: string) => `<display-text>${body}</display-text>`
const accidental = (name: string) => `<accidental-text>${name}</accidental-text>`

describe('the displayed name of a part', () => {
  test('is the name converted', () => {
    expect(drawn(text('Clarinet I'))).toMatchObject({ name: 'Clarinet I', lost: [] })
  })

  test('joins its text and its accidentals in order', () => {
    expect(drawn(text('Clarinet in B') + accidental('flat') + text(' I'))).toMatchObject({
      name: 'Clarinet in B♭ I',
      lost: [],
    })
  })

  test.each([
    ['sharp', '♯'],
    ['natural', '♮'],
    ['double-sharp', '𝄪'],
    ['flat-flat', '𝄫'],
  ])('writes a %s as its character', (name, character) => {
    expect(drawn(text('F') + accidental(name)).name).toBe(`F${character}`)
  })

  test('reports an accidental that has no character, and keeps the text', () => {
    const { name, lost } = drawn(text('Flute') + accidental('slash-flat'))

    expect(name).toBe('Flute')
    expect(lost.map(([, element]) => element)).toEqual(['accidental-text'])
  })

  test('leaves out an element MusicXML does not allow in it', () => {
    expect(drawn(text('Flute') + '<words>flat</words>').name).toBe('Flute')
  })

  // An editor breaks a long name over lines to fit the margin.
  test('is the plain name where they differ only in spaces', () => {
    expect(drawn(text('Clarinet\n') + text('in Bb')).name).toBe('Clarinet in Bb')
    expect(drawn(text('Clarinet') + text('in Bb')).name).toBe('Clarinet in Bb')
  })

  test('is written on one line', () => {
    expect(drawn(text(' Clarinet\n  I ')).name).toBe('Clarinet I')
    expect(drawn(text('Clarinet  I')).name).toBe('Clarinet I')
  })

  test('is not drawn where it is hidden or blank', () => {
    expect(drawn(text('Clarinet I'), ' print-object="no"')).toMatchObject({
      name: undefined,
      lost: [],
    })
    expect(drawn(text(' '))).toMatchObject({ name: undefined, lost: [] })
  })

  test('is drawn where the plain name is hidden', () => {
    const { name } = part(
      '<part-name print-object="no">Clar</part-name>' +
        `<part-name-display>${text('Clarinet')}</part-name-display>`,
    )

    expect(name).toBe('Clarinet')
  })
})

test('the displayed abbreviation of a part is the short name', () => {
  const { shortName, lost } = part(
    '<part-abbreviation>Cl. Bb</part-abbreviation><part-abbreviation-display>' +
      `${text('Cl. B') + accidental('flat')}</part-abbreviation-display>`,
  )

  expect(shortName).toBe('Cl. B♭')
  expect(lost).toEqual([])
})

test('the displayed name of a group is its label', () => {
  const { label, lost } = convert(
    '<part-group type="start" number="1"><group-name>Horns in Eb</group-name>' +
      `<group-name-display>${text('Horns in E') + accidental('flat')}</group-name-display>` +
      '</part-group><score-part id="P1"/><part-group type="stop" number="1"/>',
  )

  expect(label).toBe('Horns in E♭')
  expect(lost).toEqual([])
})
