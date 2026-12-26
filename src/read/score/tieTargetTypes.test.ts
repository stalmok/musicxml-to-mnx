// What a tie says of the note it ends on. MNX leaves a tie with no target type
// undefined, so a tie to the event after its own states nextNote. In a chord
// written out as an arpeggio, each note is tied to the chord over the notes after
// it: those ties state arpeggio, and the last, which joins the next event, nextNote.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { score } from '../../../tests/support/musicxml.js'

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
const WHOLE_REST = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>'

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
  const ties = mnx.parts
    .flatMap(({ measures }) => measures)
    .flatMap(({ sequences }) =>
      sequences.flatMap(({ content }) =>
        content
          .flatMap((item) =>
            item.type === 'grace' || item.type === 'tuplet' ? item.content : [item],
          )
          .flatMap((item) => ('notes' in item ? (item.notes ?? []) : []))
          .flatMap((one) => (one.ties ?? []).map((tie) => [one.pitch.step, tie.targetType])),
      ),
    )
  return { ties, lost: warnings.map((w) => [w.code, w.element]) }
}

describe('a tie to the next event of its sequence', () => {
  const stop = note('C', { tie: 'stop' })

  test.each([
    ['in its measure', [tied('C') + stop]],
    ['over the barline', [tied('C'), stop]],
    ['past silence', [tied('C') + '<forward><duration>1</duration></forward>' + stop]],
    ['from a grace note', [tied('C', { grace: true }) + stop]],
  ])('states that it ends on the next note %s', (_, measures) => {
    const { ties, lost } = convert(...measures)

    expect(ties).toEqual([['C', 'nextNote']])
    expect(lost).toEqual([])
  })

  test('is found in a tuplet', () => {
    const triplet = (step: string, tie?: 'start' | 'stop', bracket?: 'start' | 'stop') =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>2</duration>` +
      (tie ? `<tie type="${tie}"/>` : '') +
      '<voice>1</voice><type>quarter</type><time-modification><actual-notes>3</actual-notes>' +
      '<normal-notes>2</normal-notes></time-modification><notations>' +
      (tie ? `<tied type="${tie}"/>` : '') +
      (bracket ? `<tuplet type="${bracket}"/>` : '') +
      '</notations></note>'
    const { ties } = convert(
      '<attributes><divisions>3</divisions></attributes>' +
        triplet('D', undefined, 'start') +
        triplet('C', 'start') +
        triplet('C', 'stop', 'stop'),
    )

    expect(ties).toEqual([['C', 'nextNote']])
  })
})

describe('a tie past another event', () => {
  const stop = note('C', { tie: 'stop' })

  test.each([
    ['a rest', [tied('C') + REST + stop]],
    ['a rest of the whole measure', [tied('C'), WHOLE_REST, stop]],
    ['a grace note', [tied('C') + note('D', { grace: true }) + stop]],
  ])('states no target type over %s', (_, measures) => {
    const { ties } = convert(...measures)

    expect(ties).toEqual([['C', undefined]])
  })
})

describe('an arpeggio tied to its chord', () => {
  test('marks each tie over the notes after it', () => {
    const { ties, lost } = convert(tied('C') + tied('E') + tied('G') + chord('CEG'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', 'arpeggio'],
      ['G', 'nextNote'],
    ])
    expect(lost).toEqual([])
  })

  test('runs over the barline', () => {
    const { ties } = convert(tied('C') + tied('E'), chord('CE'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', 'nextNote'],
    ])
  })

  test('is one of grace notes too', () => {
    const { ties } = convert(tied('C', { grace: true }) + tied('E', { grace: true }) + chord('CE'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', 'nextNote'],
    ])
  })

  test('takes no part from a rest in it', () => {
    const { ties } = convert(tied('C') + REST + tied('E') + chord('CE'))

    expect(ties).toEqual([
      ['C', 'arpeggio'],
      ['E', 'nextNote'],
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

describe('a tie in a part that changes instrument', () => {
  const change = (diatonic: number, chromatic: number) =>
    `<attributes><transpose><diatonic>${String(diatonic)}</diatonic>` +
    `<chromatic>${String(chromatic)}</chromatic></transpose></attributes>`
  const [CONCERT, B_FLAT] = [change(0, 0), change(-1, -2)]
  const stop = note('C', { tie: 'stop' })

  test('ends on the next note of its instrument past the notes of another', () => {
    const { ties } = convert(B_FLAT + tied('C') + CONCERT + note('D') + B_FLAT + stop)

    expect(ties).toEqual([['B', 'nextNote']])
  })

  test('ends past the measure its instrument rests while another plays', () => {
    const unnamed = (body: string) => body.replaceAll('<voice>1</voice>', '')
    const { ties } = convert(
      B_FLAT + unnamed(tied('C')),
      CONCERT + unnamed(WHOLE_REST).replace('<note>', '<note print-object="no">'),
      B_FLAT + unnamed(stop),
      CONCERT + unnamed(note('C')),
    )

    expect(ties).toEqual([['B', undefined]])
  })

  test('joins the notes of an arpeggio that stand together once split', () => {
    const { ties } = convert(
      B_FLAT +
        tied('C') +
        CONCERT +
        tied('E') +
        B_FLAT +
        note('C', { tie: 'stop' }) +
        CONCERT +
        note('E', { tie: 'stop' }),
    )

    expect(ties).toEqual([
      ['B', 'nextNote'],
      ['E', 'nextNote'],
    ])
  })
})
