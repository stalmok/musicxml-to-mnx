// Statements that say nothing the output does not already draw. They give no
// warning.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../tests/support/convert.js'
import { score } from '../../tests/support/musicxml.js'

const DIVISIONS = '<attributes><divisions>1</divisions></attributes>'

function note(step: string, body = '', before = ''): string {
  return (
    `<note>${before}<pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>1</duration><voice>1</voice><type>quarter</type>${body}</note>`
  )
}
const notations = (body: string) => `<notations>${body}</notations>`
const member = (step: string, body = '') => note(step, body, '<chord/>')

function convert(body: string, partList = '') {
  const { mnx, warnings } = convertValid(
    score(`${partList}<part id="P1"><measure number="1">${DIVISIONS}${body}</measure></part>`),
  )
  return {
    mnx,
    content: mnx.parts[0]?.measures[0]?.sequences[0]?.content ?? [],
    lost: warnings.map((w) => [w.code, w.element, w.attribute]),
  }
}
const lost = (body: string, partList?: string) => convert(body, partList).lost

function listed(...ids: string[]): string {
  const instruments = ids.map(
    (id) =>
      `<score-instrument id="${id}"><instrument-name>${id}</instrument-name></score-instrument>`,
  )
  return (
    `<part-list><score-part id="P1"><part-name>Flute</part-name>${instruments.join('')}` +
    '</score-part></part-list>'
  )
}
const played = (id: string) => note('C').replace('<voice>', `<instrument id="${id}"/><voice>`)

describe('a skip through the measure', () => {
  // The skipped time draws nothing, in whichever voice or staff it is.
  test('loses nothing by naming its voice and its staff', () => {
    const forward = '<forward><duration>1</duration><voice>1</voice><staff>1</staff></forward>'

    expect(lost(note('C') + forward + note('D'))).toEqual([])
  })

  test('still reports what else it holds', () => {
    const forward = '<forward><duration>1</duration><footnote>x</footnote></forward>'

    expect(lost(note('C') + forward + note('D')).map(([, element]) => element)).toEqual([
      'footnote',
    ])
  })
})

describe('the number of a tie', () => {
  test('is not reported, because a tie joins notes of one pitch', () => {
    const tied = (type: string) => `<tied type="${type}" number="1"/>`
    const { content, lost } = convert(
      note('C', notations(tied('start'))) + note('C', notations(tied('stop'))),
    )

    expect(lost).toEqual([])
    expect(JSON.stringify(content)).toContain('"ties"')
  })
})

describe('the end of a tuplet bracket', () => {
  test('is drawn as the start says', () => {
    const third = (body: string) =>
      '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>' +
      '<voice>1</voice><type>eighth</type><time-modification><actual-notes>3</actual-notes>' +
      `<normal-notes>2</normal-notes></time-modification>${body}</note>`
    const stop =
      '<tuplet type="stop" bracket="no" show-number="none" show-type="none" line-shape="curved"/>'
    const { content, lost } = convert(
      '<attributes><divisions>3</divisions></attributes>' +
        third(notations('<tuplet type="start" bracket="yes"/>')) +
        third('') +
        third(notations(stop)),
    )

    expect(lost).toEqual([])
    expect(content[0]).toMatchObject({ type: 'tuplet', bracket: 'yes' })
  })
})

describe('the start of a tuplet bracket', () => {
  test('reports a line shape, which MNX cannot state', () => {
    const third = (type: string) =>
      note(
        'C',
        notations(`<tuplet type="${type}"${type === 'start' ? ' line-shape="curved"' : ''}/>`),
      ).replace(
        '<type>quarter</type>',
        '<type>eighth</type>' +
          '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
          '</time-modification>',
      )
    expect(
      lost('<attributes><divisions>3</divisions></attributes>' + third('start') + third('stop')),
    ).toContainEqual(['unrepresentable:attribute', 'tuplet', 'line-shape'])
  })
})

describe('the wings of a repeat', () => {
  const repeated = (winged: string) =>
    note('C') +
    `<barline location="right"><repeat direction="backward" winged="${winged}"/></barline>`

  test('are not reported where the source draws none', () => {
    expect(lost(repeated('none'))).toEqual([])
  })

  test('are reported where the source draws them', () => {
    expect(lost(repeated('curved')).map(([, ...where]) => where)).toEqual([['repeat', 'winged']])
  })
})

describe('whether an offset moves the sound', () => {
  test.each(['yes', 'no'])('is not reported as "%s"', (sound) => {
    const direction =
      '<direction><direction-type><words>dolce</words></direction-type>' +
      `<offset sound="${sound}">1</offset></direction>`

    expect(lost(direction + note('C') + note('D'))).toEqual([])
  })
})

describe('how a mark is aligned', () => {
  test('is passed over, as its position is', () => {
    const dynamics =
      '<direction><direction-type><dynamics halign="center" valign="top"><p/></dynamics>' +
      '</direction-type></direction>'
    const lyric = '<lyric justify="center"><text>la</text></lyric>'

    expect(lost(dynamics + note('C', lyric))).toEqual([])
  })
})

describe('the instrument of a note', () => {
  test('is not reported where the part sets up that one alone', () => {
    expect(lost(played('I1'), listed('I1'))).toEqual([])
  })

  test('is reported where the part sets up another too', () => {
    expect(lost(played('I1'), listed('I1', 'I2'))).toEqual([
      ['unsupported:element', 'instrument', undefined],
    ])
  })

  test('is reported where the part list does not set it up', () => {
    expect(lost(played('I2'), listed('I1'))).toEqual([
      ['unsupported:element', 'instrument', undefined],
    ])
  })

  test('is not reported on a rest, which sounds none', () => {
    const rest =
      '<note><rest/><duration>1</duration><instrument id="I2"/><voice>1</voice>' +
      '<type>quarter</type></note>'

    expect(lost(rest, listed('I1', 'I2'))).toEqual([])
  })

  test('is not reported as a count of one', () => {
    const count = '<attributes><instruments>1</instruments></attributes>'

    expect(lost(count + note('C'), listed('I1'))).toEqual([])
  })
})

describe('a slur written on a note of a chord', () => {
  const slur = (type: string, number = 1, drawn = '') =>
    `<slur type="${type}" number="${String(number)}"${drawn}/>`
  type Slurred = {
    id?: string
    slurs?: { target: string; startNote?: string; endNote?: string; side?: string }[]
    notes?: { id?: string; pitch: { step: string } }[]
  }
  const slursOf = (body: string) => {
    const { content, lost } = convert(body)
    const events = content as Slurred[]
    return {
      lost,
      slurs: events.map((event) =>
        (event.slurs ?? []).map(({ target }) => events.findIndex(({ id }) => id === target)),
      ),
    }
  }

  test('joins the chords', () => {
    expect(
      slursOf(
        note('C') +
          member('E', notations(slur('start'))) +
          note('D') +
          member('F', notations(slur('stop'))),
      ),
    ).toEqual({ lost: [], slurs: [[1], []] })
  })

  test('is drawn once where the chord’s own note writes it too', () => {
    const start = notations(slur('start'))
    const stop = notations(slur('stop'))

    expect(
      slursOf(note('C', start) + member('E', start) + note('D', stop) + member('F', stop)),
    ).toEqual({ lost: [], slurs: [[1], []] })
  })

  test('is a slur of its own under another number', () => {
    expect(
      slursOf(
        note('C', notations(slur('start'))) +
          member('E', notations(slur('start', 2))) +
          note('D', notations(slur('stop'))) +
          member('F', notations(slur('stop', 2))),
      ),
    ).toEqual({ lost: [], slurs: [[1, 1], []] })
  })

  // Each as the notes it is written on, or "-" for the whole chord.
  const notesJoined = (body: string) => {
    const { content, lost } = convert(body)
    const events = content as Slurred[]
    const written = new Map(
      events.flatMap(({ notes }) => (notes ?? []).map(({ id, pitch }) => [id, pitch.step])),
    )
    const named = (id: string | undefined) => (id === undefined ? '-' : written.get(id))
    return {
      lost,
      joined: events.flatMap(({ slurs }) =>
        (slurs ?? []).map(({ startNote, endNote }) => [named(startNote), named(endNote)]),
      ),
    }
  }

  test('names the notes it joins', () => {
    expect(
      notesJoined(
        note('C', notations(slur('start'))) +
          member('E', notations(slur('start', 2))) +
          note('D', notations(slur('stop'))) +
          member('F', notations(slur('stop', 2))),
      ),
    ).toEqual({
      lost: [],
      joined: [
        ['-', '-'],
        ['E', 'F'],
      ],
    })
  })

  test('names the one end that is written on such a note', () => {
    const { joined } = notesJoined(
      note('C') + member('E', notations(slur('start'))) + note('D', notations(slur('stop'))),
    )

    expect(joined).toEqual([['E', '-']])
  })

  test.each([
    ['side', ' placement="below"', ' placement="above"'],
    ['line', ' line-type="solid"', ' line-type="dashed"'],
  ])('is reported where it draws the start with another %s', (_what, own, other) => {
    const { lost, slurs } = slursOf(
      note('C', notations(slur('start', 1, own))) +
        member('E', notations(slur('start', 1, other))) +
        note('D', notations(slur('stop'))),
    )

    expect(slurs).toEqual([[1], []])
    expect(lost).toEqual([['inconsistent:marking', 'slur', undefined]])
  })

  // The line of a slur is read from its start, so the chord's own stop is the
  // one report.
  test('is not reported again where it draws both ends the same way', () => {
    const drawn = ' placement="below" line-type="dashed"'
    const start = notations(slur('start', 1, drawn))
    const stop = notations(slur('stop', 1, drawn))

    expect(
      slursOf(note('C', start) + member('E', start) + note('D', stop) + member('F', stop)).lost,
    ).toEqual([['unsupported:attribute', 'slur', 'line-type']])
  })

  test('is reported where it draws the stop on another side', () => {
    const { lost } = slursOf(
      note('C', notations(slur('start'))) +
        note('D', notations(slur('stop', 1, ' placement="below"'))) +
        member('F', notations(slur('stop', 1, ' placement="above"'))),
    )

    expect(lost).toEqual([['inconsistent:marking', 'slur', undefined]])
  })

  test('is not reported where it states less than the chord’s own', () => {
    const { lost } = slursOf(
      note('C', notations(slur('start', 1, ' placement="below" line-type="dashed"'))) +
        member('E', notations(slur('start'))) +
        note('D', notations(slur('stop'))),
    )

    expect(lost).toEqual([])
  })

  test('names no note where it is the whole chord’s', () => {
    const { content } = convert(
      note('C', notations(slur('start'))) + note('D', notations(slur('stop'))),
    )

    expect((content as Slurred[])[0]?.slurs?.map((found) => Object.keys(found))).toEqual([
      ['target'],
    ])
  })

  test('joins each pair of chords in turn', () => {
    const pair =
      note('C') +
      member('E', notations(slur('start'))) +
      note('D') +
      member('F', notations(slur('stop')))

    expect(notesJoined(pair + pair)).toEqual({
      lost: [],
      joined: [
        ['E', 'F'],
        ['E', 'F'],
      ],
    })
  })

  test('reports what it cannot draw once for the chord', () => {
    const start = notations(slur('start', 1, ' color="#FF0000"'))
    const { lost } = slursOf(
      note('C', start) + member('E', start) + note('D', notations(slur('stop'))),
    )

    expect(lost).toEqual([['unrepresentable:attribute', 'slur', 'color']])
  })

  // Each note of the second chord writes a stop, with the attributes given for it.
  const lostAtStops = (own: string, ...others: string[]) =>
    slursOf(
      note('C', notations(slur('start'))) +
        note('D', notations(slur('stop', 1, own))) +
        others.map((other) => member('F', notations(slur('stop', 1, other)))).join(''),
    ).lost

  const dashed = ' line-type="dashed"'
  const lineType = ['unsupported:attribute', 'slur', 'line-type']

  test.each([
    ['the second note', ['', dashed]],
    ['the third note', ['', '', dashed]],
    ['the second and third notes', ['', dashed, dashed]],
    ['every note', [dashed, dashed, dashed]],
  ] as const)('reports once the line of a stop that %s of the chord states', (_which, stops) => {
    const [own, ...others] = stops

    expect(lostAtStops(own, ...others)).toEqual([lineType])
  })

  test('reports each line that the notes of a chord state for a stop', () => {
    expect(lostAtStops(dashed, ' line-type="dotted"', dashed)).toEqual([lineType, lineType])
  })

  test.each([
    ['color', 'color="#FF0000"'],
    ['dash-length', 'dash-length="2"'],
    ['space-length', 'space-length="2"'],
  ])('reports once the %s that only later notes of a chord state', (name, written) => {
    const drawn = ` ${written}`
    const loss = ['unrepresentable:attribute', 'slur', name]
    const { lost } = slursOf(
      note('C', notations(slur('start'))) +
        member('E', notations(slur('start', 1, drawn))) +
        member('G', notations(slur('start', 1, drawn))) +
        note('D', notations(slur('stop'))),
    )

    expect(lostAtStops('', drawn, drawn)).toEqual([loss])
    expect(lost).toEqual([loss])
  })

  test('passes over where a later note of a chord places the slur', () => {
    expect(lostAtStops('', ' default-x="3" bezier-y="4"')).toEqual([])
  })

  test('reports once the line of a stop that only later notes of a chord write', () => {
    const { lost, slurs } = slursOf(
      note('C', notations(slur('start'))) +
        note('D') +
        member('F', notations(slur('stop', 1, dashed))) +
        member('A', notations(slur('stop', 1, dashed))),
    )

    expect(slurs).toEqual([[1], []])
    expect(lost).toEqual([lineType])
  })

  test('reports the line of the stop of each slur that ends on a chord', () => {
    const { lost } = slursOf(
      note('C', notations(slur('start') + slur('start', 2))) +
        note('D', notations(slur('stop', 1, dashed) + slur('stop', 2))) +
        member('F', notations(slur('stop', 1, dashed) + slur('stop', 2, dashed))),
    )

    expect(lost).toEqual([lineType, lineType])
  })

  test('reports the line and the side of a stop apart', () => {
    expect(lostAtStops('', `${dashed} placement="above"`)).toEqual([
      ['inconsistent:marking', 'slur', undefined],
      lineType,
    ])
  })

  // Each note of a chord writes the slur, with the attributes given for it.
  const lostOnChord = (type: string, ...drawn: string[]) => {
    const [own = '', ...others] = drawn.map((one) => notations(slur(type, 1, ` ${one}`)))
    const chord = note('D', own) + others.map((other) => member('F', other)).join('')
    if (type === 'start') return slursOf(chord + note('E', notations(slur('stop')))).lost
    const end = type === 'stop' ? '' : note('E', notations(slur('stop')))
    return slursOf(note('C', notations(slur('start'))) + chord + end).lost
  }
  const undefinedValue = (name: string) => ['unresolved:attribute-value', 'slur', name]
  const color = ['unrepresentable:attribute', 'slur', 'color']
  const redrawn = ['inconsistent:marking', 'slur', undefined]

  describe.each([
    ['every note', (one: string) => [one, one, one]],
    ['only later notes', (one: string) => ['', one, one]],
  ])('that %s of a chord draw(s) alike', (_which, each) => {
    test.each([
      ['start', 'line-type'],
      ['start', 'orientation'],
      ['start', 'placement'],
      ['stop', 'orientation'],
      ['stop', 'placement'],
      ['continue', 'orientation'],
      ['continue', 'placement'],
    ])('reports once, on a %s, the undefined value of %s', (type, name) => {
      expect(lostOnChord(type, ...each(`${name}="x"`))).toEqual([undefinedValue(name)])
    })

    test('reports once the color of a slur that runs on', () => {
      expect(lostOnChord('continue', ...each('color="#FF0000"'))).toEqual([color])
    })
  })

  test('reports each undefined value that the notes of a chord state', () => {
    expect(lostOnChord('stop', 'orientation="x"', 'orientation="y"', 'orientation="x"')).toEqual([
      undefinedValue('orientation'),
      undefinedValue('orientation'),
    ])
  })

  test('reports once a type that MusicXML does not define', () => {
    expect(lostOnChord('x', 'color="#FF0000"', 'color="#FF0000"')).toEqual([
      undefinedValue('type'),
      color,
    ])
  })

  test.each([
    ['start', 'placement="below"', 'placement="above"'],
    ['start', 'line-type="solid"', 'line-type="dashed"'],
    ['stop', 'placement="below"', 'placement="above"'],
  ])('reports once a %s that later notes draw another way', (type, own, other) => {
    expect(lostOnChord(type, own, other, other)).toEqual([redrawn])
    expect(lostOnChord(type, '', other, other)).toEqual([redrawn])
    expect(lostOnChord(type, own, other, own)).toEqual([redrawn])
  })

  test('passes over the side of a slur that runs on', () => {
    expect(lostOnChord('continue', 'placement="below"', 'placement="above"')).toEqual([])
  })

  test('is drawn once where one later note writes it twice', () => {
    const twice = notations(slur('start') + slur('start'))

    expect(slursOf(note('C') + member('E', twice) + note('D', notations(slur('stop'))))).toEqual({
      lost: [],
      slurs: [[1], []],
    })
  })

  test('reports a line and a side that two later notes draw another way', () => {
    expect(
      lostOnChord('start', '', 'placement="above"', 'placement="above" line-type="dashed"'),
    ).toEqual([redrawn, redrawn])
  })

  test('keeps the order of the slurs that end on one note', () => {
    const { content } = convert(
      note('C', notations(slur('start', 1, ' placement="below"') + slur('start', 2))) +
        note('D', notations(slur('stop') + slur('stop', 2))),
    )

    expect((content as Slurred[])[0]?.slurs?.map(({ side }) => side)).toEqual(['down', undefined])
  })

  test('ends the slur before it where the chord’s own note starts the next', () => {
    expect(
      slursOf(
        note('C', notations(slur('start'))) +
          note('D', notations(slur('start'))) +
          member('F', notations(slur('stop'))) +
          note('E', notations(slur('stop'))),
      ),
    ).toEqual({ lost: [], slurs: [[1], [2], []] })
  })
})
