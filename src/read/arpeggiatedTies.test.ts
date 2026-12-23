// A chord written out as an arpeggio: each note is tied to the chord, over the
// notes after it. MNX marks a tie over other events of an arpeggio, and the last
// tie joins the next event, as any other.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../tests/support/convert.js'
import { score } from '../../tests/support/musicxml.js'

interface Written {
  tie?: 'start' | 'stop'
  voice?: number
  chord?: boolean
  grace?: boolean
}

function note(step: string, { tie, voice = 1, chord = false, grace = false }: Written = {}) {
  return (
    `<note>${grace ? '<grace/>' : ''}${chord ? '<chord/>' : ''}` +
    `<pitch><step>${step}</step><octave>4</octave></pitch>` +
    (grace ? '' : '<duration>1</duration>') +
    (tie ? `<tie type="${tie}"/>` : '') +
    `<voice>${String(voice)}</voice><type>quarter</type>` +
    (tie ? `<notations><tied type="${tie}"/></notations>` : '') +
    '</note>'
  )
}
const tied = (step: string, more: Written = {}) => note(step, { tie: 'start', ...more })
const chord = (steps: string, voice = 1) =>
  [...steps].map((step, at) => note(step, { tie: 'stop', chord: at > 0, voice })).join('')
const REST = '<note><rest/><duration>1</duration><voice>1</voice><type>quarter</type></note>'

/** Every tie as the step it starts on and its target type, and the warnings. */
function convert(...measures: string[]) {
  const { mnx, warnings } = convertValid(
    score(
      '<part id="P1">' +
        measures
          .map(
            (body, at) =>
              `<measure number="${String(at + 1)}"><attributes><divisions>1</divisions>` +
              `</attributes>${body}</measure>`,
          )
          .join('') +
        '</part>',
    ),
  )
  const ties = (mnx.parts[0]?.measures ?? []).flatMap(({ sequences }) =>
    sequences.flatMap(({ content }) =>
      content
        .flatMap((item) => (item.type === 'grace' ? item.content : [item]))
        .flatMap((item) => ('notes' in item ? (item.notes ?? []) : []))
        .flatMap((one) => (one.ties ?? []).map((tie) => [one.pitch.step, tie.targetType])),
    ),
  )
  return { ties, lost: warnings.map((w) => [w.code, w.element]) }
}

describe('an arpeggio tied to its chord', () => {
  test('marks each tie over the notes after it', () => {
    const { ties, lost } = convert(tied('C') + tied('E') + tied('G') + chord('CEG'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', 'arpeggio'],
      ['G', undefined],
    ])
    expect(lost).toEqual([])
  })

  test('runs over the barline', () => {
    const { ties } = convert(tied('C') + tied('E'), chord('CE'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', undefined],
    ])
  })

  test('is one of grace notes too', () => {
    const { ties } = convert(tied('C', { grace: true }) + tied('E', { grace: true }) + chord('CE'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', undefined],
    ])
  })

  test('takes no part from a rest in it', () => {
    const { ties } = convert(tied('C') + REST + tied('E') + chord('CE'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', undefined],
    ])
  })
})

describe('a tie over other events that is no arpeggio', () => {
  test.each([
    ['a note that is not tied', tied('C') + note('D') + tied('E') + chord('CE')],
    [
      'a note tied to another chord',
      tied('C') + tied('D') + note('D', { tie: 'stop' }) + tied('E') + chord('CE'),
    ],
  ])('states no target type over %s', (_, body) => {
    const { ties } = convert(body)

    expect(ties[0]).toEqual(['C', undefined])
  })

  test('crosses voices where its chord is in another', () => {
    const { ties } = convert(
      tied('C') +
        tied('E') +
        '<backup><duration>2</duration></backup>' +
        note('A', { voice: 2 }) +
        note('A', { voice: 2 }) +
        chord('CE', 2),
    )

    expect(ties).toEqual([
      ['C', 'crossVoice'],
      ['E', 'crossVoice'],
    ])
  })
})
