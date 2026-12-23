// A dynamic written in the <notations> of a note. MNX states every dynamic on
// the measure, so it goes where the note starts.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../tests/support/convert.js'
import { score } from '../../tests/support/musicxml.js'

const dynamics = (inner: string, attributes = '') =>
  `<notations><dynamics${attributes}>${inner}</dynamics></notations>`
const note = (body = '', { chord = false, step = 'C', voice = 1, staff = 1 } = {}) =>
  `<note>${chord ? '<chord/>' : ''}<pitch><step>${step}</step><octave>4</octave></pitch>` +
  `<duration>1</duration><voice>${String(voice)}</voice><type>quarter</type>` +
  `<staff>${String(staff)}</staff>${body}</note>`

function convert(body: string, staves = 1) {
  const { mnx, warnings } = convertValid(
    score(
      '<part id="P1"><measure number="1"><attributes><divisions>1</divisions>' +
        `<staves>${String(staves)}</staves></attributes>${body}</measure></part>`,
    ),
  )
  const measure = mnx.parts[0]?.measures[0]
  return {
    dynamics: measure?.dynamics,
    text: measure?.text,
    lost: warnings.map((w) => [w.code, w.element, w.attribute]),
  }
}

describe('a dynamic written on a note', () => {
  test('is converted where the note starts', () => {
    const { dynamics: found, lost } = convert(
      note() + note(dynamics('<p/>', ' placement="below"')) + note(),
    )

    expect(found).toEqual([
      { type: 'immediate', value: 'p', placement: 'below', position: { fraction: [1, 4] } },
    ])
    expect(lost).toEqual([])
  })

  test('is converted where the chord of the note starts', () => {
    const { dynamics: found, lost } = convert(
      note() + note() + note(dynamics('<f/>'), { chord: true, step: 'E' }),
    )

    expect(found).toEqual([{ type: 'immediate', value: 'f', position: { fraction: [1, 4] } }])
    expect(lost).toEqual([])
  })

  test('is written once where every note of a chord states it', () => {
    const marked = dynamics('<f/>')
    const { dynamics: found, lost } = convert(
      note(marked) + note(marked, { chord: true, step: 'E' }),
    )

    expect(found).toHaveLength(1)
    expect(lost).toEqual([])
  })

  test('is on the staff of the note', () => {
    expect(convert(note(dynamics('<f/>'), { staff: 2 }), 2).dynamics).toMatchObject([{ staff: 2 }])
  })

  test('is for the voice of the note where another voice states one', () => {
    const { dynamics: found, lost } = convert(
      note(dynamics('<f/>')) +
        '<backup><duration>1</duration></backup>' +
        note(dynamics('<p/>'), { step: 'A', voice: 2 }),
    )

    expect(found).toMatchObject([
      { value: 'f', voice: '1' },
      { value: 'p', voice: '2' },
    ])
    expect(lost).toEqual([])
  })

  test('takes the wording around it', () => {
    const { dynamics: found, lost } = convert(
      note(
        dynamics(
          '<other-dynamics>sempre</other-dynamics><f/><other-dynamics>subito</other-dynamics>',
        ),
      ),
    )

    expect(found).toMatchObject([{ value: 'f', prefix: 'sempre', suffix: 'subito' }])
    expect(lost).toEqual([])
  })

  test('is an expression text where it is wording alone', () => {
    const { text, lost } = convert(
      note(dynamics('<other-dynamics>dolce</other-dynamics>', ' placement="above"')),
    )

    expect(text).toEqual([
      {
        text: [{ text: 'dolce' }],
        type: 'expression',
        placement: 'above',
        position: { fraction: [0, 1] },
      },
    ])
    expect(lost).toEqual([])
  })

  test('is converted on a rest', () => {
    const rest = note(dynamics('<f/>')).replace(/<pitch>.*<\/pitch>/, '<rest/>')
    const { dynamics: found, lost } = convert(rest + note())

    expect(found).toHaveLength(1)
    expect(lost).toEqual([])
  })
})
