// A rest hidden with print-object="no" is time with nothing drawn in it,
// which MNX states as a space. A space holds nothing else, so a hidden rest
// carrying what only an event holds stays an event.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'

const FOUR_FOUR = '<time><beats>4</beats><beat-type>4</beat-type></time>'
const THREE_FOUR = '<time><beats>3</beats><beat-type>4</beat-type></time>'

function measures(bodies: readonly string[], time = FOUR_FOUR): string {
  const written = bodies.map(
    (body, index) =>
      `<measure number="${String(index + 1)}">` +
      (index === 0 ? `<attributes><divisions>12</divisions>${time}</attributes>` : '') +
      `${body}</measure>`,
  )
  return `<score-partwise><part id="P1">${written.join('')}</part></score-partwise>`
}

const note = (duration: number, type: string, inner = '') =>
  `<note><pitch><step>C</step><octave>5</octave></pitch><duration>${String(duration)}</duration>` +
  `<voice>1</voice><type>${type}</type>${inner}</note>`

const hidden = (duration: number, type: string, inner = '') =>
  `<note print-object="no"><rest/><duration>${String(duration)}</duration><voice>1</voice>` +
  `<type>${type}</type>${inner}</note>`

const hiddenMeasure = (duration: number, inner = '') =>
  `<note print-object="no"><rest measure="yes"/><duration>${String(duration)}</duration>` +
  `<voice>1</voice>${inner}</note>`

const GRACE =
  '<note><grace/><pitch><step>D</step><octave>5</octave></pitch><voice>1</voice>' +
  '<type>eighth</type></note>'

const triplet = (inner: string) =>
  '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
  `</time-modification>${inner}`

const space = (num: number, den: number) => ({ type: 'space', duration: [num, den] })

/** The one sequence of the first measure, and each warning's code, element and attribute. */
function convert(body: string, time?: string) {
  const { mnx, warnings } = convertValid(measures([body], time))
  const sequences = mnx.parts[0]?.measures[0]?.sequences ?? []
  return {
    sequences,
    content: sequences[0]?.content ?? [],
    fullMeasure: sequences[0]?.fullMeasure,
    warnings: warnings.map((w) => [w.code, w.element, w.attribute]),
    messages: warnings.map((w) => w.message),
  }
}

const drawnAnyway = ['unrepresentable:attribute', 'note', 'print-object']

describe('a hidden rest', () => {
  test('is written as a space of its value beside notes', () => {
    const { content, warnings } = convert(
      note(12, 'quarter') + hidden(18, 'quarter', '<dot/>') + note(18, 'quarter', '<dot/>'),
    )

    expect(content).toMatchObject([{ notes: [{}] }, space(3, 8), { notes: [{}] }])
    expect(warnings).toEqual([])
  })

  test('is written as a space of its duration where it states no value', () => {
    const { content, warnings } = convert(
      note(24, 'half') + hidden(24, 'half').replace('<type>half</type>', ''),
    )

    expect(content).toMatchObject([{ notes: [{}] }, space(1, 2)])
    expect(warnings).toEqual([])
  })

  test('takes its written value inside a tuplet, which the ratio scales', () => {
    const bracket = (type: string) => `<notations><tuplet type="${type}"/></notations>`
    const { content, warnings } = convert(
      note(4, 'eighth', triplet(bracket('start'))) +
        hidden(4, 'eighth', triplet('')) +
        note(4, 'eighth', triplet(bracket('stop'))) +
        note(36, 'half', '<dot/>'),
    )

    expect(content[0]).toMatchObject({
      type: 'tuplet',
      inner: { multiple: 3 },
      content: [{ notes: [{}] }, space(1, 8), { notes: [{}] }],
    })
    expect(warnings).toEqual([])
  })

  test('loses nothing where a hidden block holds its tuplet marker', () => {
    const hide = (type: string) =>
      `<notations print-object="no"><tuplet type="${type}"/></notations>`
    const { content, warnings } = convert(
      hidden(4, 'eighth', triplet(hide('start'))) +
        note(4, 'eighth', triplet('')) +
        hidden(4, 'eighth', triplet(hide('stop'))) +
        note(36, 'half', '<dot/>'),
    )

    expect(content[0]).toMatchObject({
      type: 'tuplet',
      content: [space(1, 8), { notes: [{}] }, space(1, 8)],
    })
    expect(warnings).toEqual([])
  })

  test('loses nothing by the stem, height or parentheses it states', () => {
    const { content, warnings } = convert(
      note(24, 'half') +
        hidden(24, 'half', '<stem>up</stem><notehead parentheses="yes">normal</notehead>').replace(
          '<rest/>',
          '<rest><display-step>B</display-step><display-octave>4</display-octave></rest>',
        ),
      `${FOUR_FOUR}<clef><sign>G</sign><line>2</line></clef>`,
    )

    expect(content).toMatchObject([{ notes: [{}] }, space(1, 2)])
    expect(warnings).toEqual([])
  })

  test('keeps the staff of a voice that holds nothing else', () => {
    const { mnx, warnings } = convertValid(
      measures([
        '<attributes><staves>2</staves></attributes>' +
          note(48, 'whole', '<staff>1</staff>') +
          '<backup><duration>48</duration></backup>' +
          (
            hidden(24, 'half', '<staff>2</staff>') + hidden(24, 'half', '<staff>2</staff>')
          ).replaceAll('<voice>1</voice>', '<voice>2</voice>'),
      ]),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[1]).toEqual({
      staff: 2,
      voice: '2',
      content: [space(1, 2), space(1, 2)],
    })
    expect(warnings).toEqual([])
  })

  // Each mark is drawn, and only an event holds it.
  test.each([
    ['a fermata', '<notations><fermata/></notations>'],
    ['an articulation', '<notations><articulations><accent/></articulations></notations>'],
    ['a lyric', '<lyric><syllabic>single</syllabic><text>la</text></lyric>'],
  ])('stays an event where it carries %s', (_, inner) => {
    const { content, warnings, messages } = convert(note(24, 'half') + hidden(24, 'half', inner))

    expect(content).toMatchObject([{ notes: [{}] }, { rest: {} }])
    expect(warnings).toEqual([drawnAnyway])
    expect(messages).toEqual([
      'A <note> hidden with print-object="no" is drawn anyway, because MNX cannot mark it ' +
        'invisible.',
    ])
  })

  test('is the only note written as a space, so a hidden pitched note stays', () => {
    const sounded = note(24, 'half').replace('<note>', '<note print-object="no">')
    const { content, warnings } = convert(sounded + hidden(24, 'half'))

    expect(content).toMatchObject([{ notes: [{ pitch: { step: 'C', octave: 5 } }] }, space(1, 2)])
    expect(warnings).toEqual([drawnAnyway])
  })

  test.each([
    ['starts', 'start', 'stop'],
    ['ends', 'stop', 'start'],
  ])('stays an event where a slur %s on it', (_, onRest, onNote) => {
    const slur = (type: string) => `<notations><slur type="${type}" number="1"/></notations>`
    const rest = hidden(24, 'half', slur(onRest))
    const sounded = note(24, 'half', slur(onNote))
    const { content, warnings } = convert(onRest === 'start' ? rest + sounded : sounded + rest)

    expect(content.map((item) => 'rest' in item)).toEqual([onRest === 'start', onRest === 'stop'])
    expect(warnings).toEqual([drawnAnyway])
  })

  test('is a space under a slur that passes over it', () => {
    const slur = (type: string) => `<notations><slur type="${type}" number="1"/></notations>`
    const { content, warnings } = convert(
      note(12, 'quarter', slur('start')) +
        hidden(12, 'quarter', slur('continue')) +
        note(24, 'half', slur('stop')),
    )

    expect(content).toMatchObject([{ notes: [{}] }, space(1, 4), { notes: [{}] }])
    expect(warnings).toEqual([])
  })

  test('stays an event where a melisma line ends at it', () => {
    const sung = '<lyric><syllabic>single</syllabic><text>la</text><extend type="start"/></lyric>'
    const { content, warnings } = convert(
      note(24, 'half', sung) + hidden(24, 'half', '<lyric><extend type="stop"/></lyric>'),
    )

    expect(content).toMatchObject([{ notes: [{}] }, { rest: {} }])
    expect(warnings).toEqual([drawnAnyway])
  })

  describe('under a melisma line', () => {
    const start = '<lyric><text>la</text><extend type="start"/></lyric>'
    const held = (type: string, line = 1) =>
      `<lyric number="${String(line)}"><extend type="${type}"/></lyric>`
    const syllable = '<lyric><text>lo</text></lyric>'
    const FIVE_FOUR = '<time><beats>5</beats><beat-type>4</beat-type></time>'

    /** Every item of the part, the item each line of a syllable runs to, and the warnings. */
    const convertLine = (bodies: readonly string[], time?: string) => {
      const { mnx, warnings } = convertValid(measures(bodies, time))
      const items = (mnx.parts[0]?.measures ?? []).flatMap((measure) =>
        (measure.sequences[0]?.content ?? []).flatMap((item) =>
          item.type === 'tuplet' ? item.content : [item],
        ),
      )
      const at = new Map(items.flatMap((item, index) => ('id' in item ? [[item.id, index]] : [])))
      const targets = items.flatMap((item) =>
        Object.values(('lyrics' in item ? item.lyrics?.lines : undefined) ?? {}).flatMap(
          ({ extender }) => (extender?.target === undefined ? [] : [at.get(extender.target)]),
        ),
      )
      return {
        items: items.map((item) =>
          item.type === 'space'
            ? item.duration.join('/')
            : 'rest' in item
              ? 'rest'
              : (item.type ?? 'note'),
        ),
        targets,
        warnings: warnings.map((w) => [w.code, w.element, w.attribute]),
      }
    }

    test.each([
      [
        'a stop',
        [
          note(12, 'quarter', start) +
            hidden(12, 'quarter', held('continue')) +
            note(24, 'half', held('stop')),
        ],
      ],
      [
        'a continue',
        [
          note(12, 'quarter', start) +
            hidden(12, 'quarter', held('continue')) +
            note(24, 'half', held('continue')),
        ],
      ],
      [
        'a stop in the next measure',
        [
          note(24, 'half', start) + hidden(24, 'half', held('continue')),
          note(48, 'whole', held('stop')),
        ],
      ],
    ])('is a space where the line goes on to %s', (_, bodies) => {
      const { items, targets, warnings } = convertLine(bodies)

      expect(items).toEqual(['note', bodies.length > 1 ? '1/2' : '1/4', 'note'])
      expect(targets).toEqual([2])
      expect(warnings).toEqual([])
    })

    test.each([
      ['at the next syllable', syllable],
      ['with the part', ''],
    ])('stays an event where the line ends %s', (_, next) => {
      expect(
        convertLine([
          note(12, 'quarter', start) +
            hidden(12, 'quarter', held('continue')) +
            note(24, 'half', next),
        ]),
      ).toEqual({ items: ['note', 'rest', 'note'], targets: [1], warnings: [drawnAnyway] })
    })

    test('is a space where the line goes on to another hidden rest, which stays an event', () => {
      expect(
        convertLine([
          note(12, 'quarter', start) +
            hidden(12, 'quarter', held('continue')) +
            hidden(24, 'half', held('stop')),
        ]),
      ).toEqual({ items: ['note', '1/4', 'rest'], targets: [2], warnings: [drawnAnyway] })
    })

    test('stays an event where one of two lines ends at it', () => {
      const both = start + start.replace('<lyric>', '<lyric number="2">')
      expect(
        convertLine([
          note(12, 'quarter', both) +
            hidden(12, 'quarter', held('continue') + held('stop', 2)) +
            note(24, 'half', held('stop')),
        ]),
      ).toEqual({ items: ['note', 'rest', 'note'], targets: [2, 1], warnings: [drawnAnyway] })
    })

    // The <extend> on the first note of the chord reaches the line until the
    // second note starts one of its own.
    test('stays an event where the chord after it restates the start of its own line', () => {
      const member = note(24, 'half', start.replace('la', 'lo'))
        .replace('<note>', '<note><chord/>')
        .replace('<step>C', '<step>E')
      expect(
        convertLine([
          note(12, 'quarter', start) +
            hidden(12, 'quarter', held('continue')) +
            note(24, 'half', held('continue')) +
            member,
        ]),
      ).toEqual({ items: ['note', 'rest', 'note'], targets: [1], warnings: [drawnAnyway] })
    })

    test('stays an event where it carries a fermata', () => {
      const fermata = '<notations><fermata/></notations>'
      expect(
        convertLine([
          note(12, 'quarter', start) +
            hidden(12, 'quarter', fermata + held('continue')) +
            note(24, 'half', held('stop')),
        ]),
      ).toEqual({ items: ['note', 'rest', 'note'], targets: [2], warnings: [drawnAnyway] })
    })

    test('takes its written value inside a tuplet', () => {
      const bracket = (type: string) => `<notations><tuplet type="${type}"/></notations>`
      expect(
        convertLine([
          note(4, 'eighth', triplet(bracket('start')) + start) +
            hidden(4, 'eighth', triplet('') + held('continue')) +
            note(4, 'eighth', triplet(bracket('stop')) + held('stop')) +
            note(36, 'half', '<dot/>'),
        ]),
      ).toEqual({ items: ['note', '1/8', 'note', 'note'], targets: [2], warnings: [] })
    })

    test.each([
      ['marked as the measure’s', hiddenMeasure(48, held('continue')), FOUR_FOUR, 48, '1/1'],
      [
        'written as a whole rest in 3/4',
        hidden(36, 'whole', held('continue')),
        THREE_FOUR,
        36,
        '3/4',
      ],
      [
        'whose length no note value writes',
        hidden(60, 'whole', held('continue')),
        FIVE_FOUR,
        60,
        '5/4',
      ],
      [
        'that states no duration',
        hiddenMeasure(0, `<type>whole</type>${held('continue')}`).replace(
          '<duration>0</duration>',
          '',
        ),
        FIVE_FOUR,
        60,
        '5/4',
      ],
      [
        'that runs past the time signature',
        hiddenMeasure(60, `<type>whole</type>${held('continue')}`),
        FOUR_FOUR,
        48,
        '1/1',
      ],
    ])(
      'is a space of its length where it fills the measure, %s',
      (_, rest, time, whole, length) => {
        const quarters = (lyrics: string) =>
          note(12, 'quarter', lyrics) + note(12, 'quarter').repeat(whole / 12 - 1)
        const { items, targets, warnings } = convertLine(
          [quarters(start), rest, quarters(held('stop'))],
          time,
        )

        expect(items[whole / 12]).toBe(length)
        expect(targets).toEqual([whole / 12 + 1])
        expect(warnings).toEqual([])
      },
    )

    test('loses the value it is drawn as where it fills the measure and the line ends at it', () => {
      const { items, targets, warnings } = convertLine(
        [note(36, 'half', `<dot/>${start}`), hidden(36, 'whole', held('continue'))],
        THREE_FOUR,
      )

      expect(items).toEqual(['note', 'rest'])
      expect(targets).toEqual([1])
      expect(warnings).toEqual([drawnAnyway, ['unrepresentable:rest-value', 'note', undefined]])
    })

    // Beside a grace note, the rest is written as its value.
    test.each([
      ['before', ['grace', '1/1']],
      ['after', ['1/1', 'grace']],
    ])('reports a value that does not last its duration, with a grace note %s it', (_, written) => {
      const rest = hidden(60, 'whole', held('continue'))
      const { items, warnings } = convertLine(
        [
          note(48, 'whole', start) + note(12, 'quarter'),
          written[0] === 'grace' ? GRACE + rest : rest + GRACE,
          note(48, 'whole', held('stop')) + note(12, 'quarter'),
        ],
        FIVE_FOUR,
      )

      expect(items.slice(2, 4)).toEqual(written)
      expect(warnings).toEqual([['inconsistent:duration', 'note', undefined]])
    })

    test('loses no drawn value beside a grace note', () => {
      const { items, warnings } = convertLine(
        [
          note(36, 'half', `<dot/>${start}`),
          GRACE + hidden(36, 'whole', held('continue')),
          note(36, 'half', `<dot/>${held('stop')}`),
        ],
        THREE_FOUR,
      )

      expect(items).toEqual(['note', 'grace', '3/4', 'note'])
      expect(warnings).toEqual([])
    })

    // The written value is the one converted, as it is with no line over it.
    test('is a space of its value where it alone is in its measure and lasts another length', () => {
      const { items, warnings } = convertLine([
        note(48, 'whole', start),
        hidden(24, 'whole', held('continue')),
        note(48, 'whole', held('stop')),
      ])

      expect(items).toEqual(['note', '1/1', 'note'])
      expect(warnings).toEqual([['inconsistent:duration', 'note', undefined]])
    })

    test('takes its written value in a tuplet that is the whole of its voice', () => {
      const bracket = (type: string) => `<notations><tuplet type="${type}"/></notations>`
      const { items, warnings } = convertLine([
        note(48, 'whole', start),
        note(8, 'quarter', triplet(bracket('start'))) +
          hidden(8, 'quarter', triplet('') + held('continue')).replace(
            '<rest/>',
            '<rest measure="yes"/>',
          ) +
          note(8, 'quarter', triplet(bracket('stop'))),
        note(48, 'whole', held('stop')),
      ])

      expect(items).toEqual(['note', 'note', '1/4', 'note', 'note'])
      expect(warnings).toEqual([])
    })

    test('stays drawn where a drawn rest is written over it', () => {
      const { items, warnings } = convertLine([
        note(48, 'whole', start),
        hiddenMeasure(48, held('continue')) +
          '<backup><duration>48</duration></backup>' +
          hidden(48, 'whole').replace(' print-object="no"', ''),
        note(48, 'whole', held('stop')),
      ])

      expect(items).toEqual(['note', 'rest', 'note'])
      expect(warnings).toEqual([drawnAnyway, ['redundant:rest', 'rest', undefined]])
    })
  })

  test('stays an event under a beam', () => {
    const beam = (kind: string) => `<beam number="1">${kind}</beam>`
    const { mnx, warnings } = convertValid(
      measures([
        note(6, 'eighth', beam('begin')) +
          hidden(6, 'eighth', beam('continue')) +
          note(6, 'eighth', beam('end')) +
          note(6, 'eighth') +
          note(24, 'half'),
      ]),
    )

    expect(mnx.parts[0]?.measures[0]?.beams?.[0]?.events).toHaveLength(3)
    expect(warnings.map((w) => [w.code, w.element, w.attribute])).toEqual([drawnAnyway])
  })

  test('stays an event as one of the two notes of a tremolo', () => {
    const tremolo = (type: string) =>
      `<notations><ornaments><tremolo type="${type}">3</tremolo></ornaments></notations>`
    const half =
      '<time-modification><actual-notes>2</actual-notes><normal-notes>1</normal-notes>' +
      '</time-modification>'
    const { content, warnings } = convert(
      note(12, 'half', half + tremolo('start')) +
        hidden(12, 'half', half + tremolo('stop')) +
        note(24, 'half'),
    )

    expect(content[0]).toMatchObject({
      type: 'tremolo',
      content: [{ notes: [{}] }, { rest: {} }],
    })
    expect(warnings).toEqual([drawnAnyway])
  })

  test('stays an event as a grace note', () => {
    const { content, warnings } = convert(
      '<note print-object="no"><grace/><rest/><voice>1</voice><type>eighth</type></note>' +
        note(48, 'whole'),
    )

    expect(content[0]).toMatchObject({ type: 'grace', content: [{ rest: {} }] })
    expect(warnings).toEqual([drawnAnyway])
  })

  // Silence ends the grace notes before it. A tie from another voice reaches
  // the grace note its note sounds beside, and not one before the silence.
  test.each([
    ['a drawn rest', hidden(12, 'quarter').replace(' print-object="no"', '')],
    ['a hidden rest', hidden(12, 'quarter')],
    ['time passed over', '<forward><duration>12</duration></forward>'],
  ])('ends a tie on the grace note after %s', (_, silence) => {
    const tied = (type: string) => `<notations><tied type="${type}"/></notations></note>`
    const grace =
      '<note><grace/><pitch><step>C</step><octave>5</octave></pitch><tie type="stop"/>' +
      `<voice>1</voice><type>eighth</type>${tied('stop')}`
    const { mnx } = convertValid(
      measures([
        silence +
          grace +
          silence +
          grace +
          '<backup><duration>24</duration></backup>' +
          '<note><pitch><step>C</step><octave>5</octave></pitch><duration>24</duration>' +
          `<tie type="start"/><voice>2</voice><type>half</type>${tied('start')}`,
      ]),
    )
    const [first, second] = mnx.parts[0]?.measures[0]?.sequences ?? []
    const graceIds = first?.content.flatMap((item) =>
      item.type === 'grace' ? item.content.map((event) => event.notes?.[0]?.id) : [],
    )
    const [started] = second?.content ?? []
    const target = started && 'notes' in started ? started.notes?.[0]?.ties?.[0]?.target : undefined

    expect(graceIds).toHaveLength(2)
    expect(target).toBeDefined()
    expect(target).toBe(graceIds?.[1])
  })
})

describe('a hidden rest that fills the measure', () => {
  test.each([
    ['marked as the measure’s', hiddenMeasure(48), FOUR_FOUR, space(1, 1)],
    [
      'drawn to the measure with no value',
      hiddenMeasure(36).replace(' measure="yes"', ''),
      THREE_FOUR,
      space(3, 4),
    ],
    ['written as a whole rest in 4/4', hidden(48, 'whole'), FOUR_FOUR, space(1, 1)],
    ['written as a whole rest in 3/4', hidden(36, 'whole'), THREE_FOUR, space(3, 4)],
    ['with no time signature and no note value', hiddenMeasure(60), '', space(5, 4)],
    [
      'whose length no note value writes in its time signature',
      hidden(60, 'whole'),
      '<time><beats>5</beats><beat-type>4</beat-type></time>',
      space(5, 4),
    ],
  ])('is a space of its length, %s', (_, rest, time, expected) => {
    const { content, fullMeasure, warnings } = convert(rest, time)

    expect(content).toEqual([expected])
    expect(fullMeasure).toBeUndefined()
    expect(warnings).toEqual([])
  })

  test.each([
    ['marked as the measure’s', hiddenMeasure(12)],
    ['written as a whole rest', hiddenMeasure(12, '<type>whole</type>')],
  ])('lasts as long as a measure shorter than the time signature, %s', (_, rest) => {
    expect(convert(rest)).toMatchObject({ content: [space(1, 4)], warnings: [] })
  })

  test('is drawn as an event under a fermata beside a grace note', () => {
    const { content, warnings } = convert(
      GRACE + hiddenMeasure(48, '<notations><fermata/></notations>'),
    )

    expect(content).toMatchObject([{ type: 'grace' }, { rest: {}, fermata: {} }])
    expect(warnings).toEqual([drawnAnyway])
  })

  // A duration of zero says nothing about how long the rest lasts.
  test.each([
    ['marked as the measure’s', hiddenMeasure(0)],
    ['written as a whole rest', hiddenMeasure(0, '<type>whole</type>')],
  ])('lasts the measure where its duration is zero, %s', (_, rest) => {
    expect(convert(rest, THREE_FOUR)).toMatchObject({ content: [space(3, 4)], warnings: [] })
  })

  test('is a space of its value where no duration or time signature says how long it is', () => {
    const rest = hiddenMeasure(48, '<type>half</type>').replace('<duration>48</duration>', '')

    expect(convert(rest, '')).toMatchObject({ content: [space(1, 2)], warnings: [] })
  })

  test.each([
    ['marked as the measure’s', hiddenMeasure(1)],
    ['written as a whole rest', hiddenMeasure(1, '<type>whole</type>')],
  ])('lasts the measure where the source states no divisions, %s', (_, rest) => {
    const { mnx, warnings } = convertValid(
      measures([rest], THREE_FOUR).replace('<divisions>12</divisions>', ''),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.content).toEqual([space(3, 4)])
    expect(warnings.map((w) => w.code)).toEqual(['missing:divisions'])
  })

  test('lasts its duration where it states a stem', () => {
    const { content, warnings } = convert(
      hidden(60, 'whole', '<stem>up</stem>'),
      '<time><beats>5</beats><beat-type>4</beat-type></time>',
    )

    expect(content).toEqual([space(5, 4)])
    expect(warnings).toEqual([])
  })

  // MNX's rest on the sequence states no length. A space does, and MNX
  // treats a sequence that runs past its time signature as an error.
  test.each([
    ['', hiddenMeasure(60)],
    [' where it is written as a whole rest', hiddenMeasure(60, '<type>whole</type>')],
    [' after silence', '<forward><duration>12</duration></forward>' + hiddenMeasure(48)],
  ])('lasts no longer than the time signature%s', (_, body) => {
    const { content, warnings } = convert(body)
    const lengths = content.map((item) =>
      item.type === 'space' ? item.duration[0] / item.duration[1] : NaN,
    )

    expect(lengths.reduce((sum, one) => sum + one, 0)).toBe(1)
    expect(warnings).toEqual([])
  })

  test('stays on the sequence where silence before it fills the time signature', () => {
    const { fullMeasure, warnings } = convert(
      '<forward><duration>48</duration></forward>' + hiddenMeasure(48),
    )

    expect(fullMeasure).toEqual({})
    expect(warnings).toEqual([drawnAnyway])
  })

  test('stays on the sequence where nothing says how long it lasts', () => {
    const { content, fullMeasure, warnings } = convert(
      hiddenMeasure(48).replace('<duration>48</duration>', ''),
      '',
    )

    expect(content).toEqual([])
    expect(fullMeasure).toEqual({})
    expect(warnings).toEqual([drawnAnyway])
  })

  test.each([
    ['marked as the measure’s', hiddenMeasure(48, '<notations><fermata/></notations>')],
    ['written as a whole rest', hidden(48, 'whole', '<notations><fermata/></notations>')],
  ])('stays on the sequence under a fermata, %s', (_, rest) => {
    const { content, fullMeasure, warnings } = convert(
      rest.replace('<duration>48', '<duration>36'),
      THREE_FOUR,
    )

    expect(content).toEqual([])
    expect(fullMeasure).toMatchObject({ fermata: {} })
    expect(warnings).toEqual([drawnAnyway])
  })

  test.each([
    ['before', GRACE + hiddenMeasure(48)],
    ['after', hiddenMeasure(48) + GRACE],
  ])('is a space with grace notes %s it', (_, body) => {
    const { content, warnings } = convert(body)

    expect(content).toContainEqual(space(1, 1))
    expect(content).toHaveLength(2)
    expect(warnings).toEqual([])
  })

  // The value a rest is drawn as is lost where it stays an event, and a
  // hidden rest is drawn as none.
  test('loses no drawn value beside other notes', () => {
    const { content, warnings } = convert(GRACE + hidden(36, 'whole'), THREE_FOUR)

    expect(content).toMatchObject([{ type: 'grace' }, space(3, 4)])
    expect(warnings).toEqual([])
  })

  // The rest written over it is dropped, so the measure's rest is what is
  // left to draw it.
  test('stays drawn where a drawn rest is written over it', () => {
    const { fullMeasure, warnings } = convert(
      hiddenMeasure(48) +
        '<backup><duration>48</duration></backup>' +
        hidden(48, 'whole').replace(' print-object="no"', ''),
    )

    expect(fullMeasure).toEqual({})
    expect(warnings).toEqual([drawnAnyway, ['redundant:rest', 'rest', undefined]])
  })

  test('stays hidden where another hidden rest is written over it', () => {
    const { content, warnings } = convert(
      hiddenMeasure(48) + '<backup><duration>48</duration></backup>' + hidden(48, 'whole'),
    )

    expect(content).toEqual([space(1, 1)])
    expect(warnings).toEqual([['redundant:rest', 'rest', undefined]])
  })

  // A lyric with no words keeps the rest an event.
  test('stays drawn as an event where a drawn rest is written over it', () => {
    const { content, warnings } = convert(
      hiddenMeasure(48, '<lyric><text> </text></lyric>') +
        '<backup><duration>48</duration></backup>' +
        hidden(48, 'whole').replace(' print-object="no"', ''),
    )

    expect(content).toMatchObject([{ rest: {} }])
    expect(warnings).toEqual([drawnAnyway, ['redundant:rest', 'rest', undefined]])
  })

  test('is reported as lost where it and a drawn rest over it are written as a space', () => {
    const { content, warnings } = convert(
      GRACE + hiddenMeasure(60) + hidden(12, 'quarter').replace(' print-object="no"', ''),
      '<time><beats>5</beats><beat-type>4</beat-type></time>',
    )

    expect(content).toMatchObject([{ type: 'grace' }, space(5, 4)])
    expect(warnings).toEqual([
      ['unrepresentable:grace-beside-rest', 'rest', undefined],
      ['redundant:rest', 'rest', undefined],
    ])
  })

  test('keeps the value it is drawn as where a drawn rest repeats it', () => {
    const { mnx, warnings } = convertValid(
      measures(
        [
          '<attributes><measure-style><multiple-rest>2</multiple-rest></measure-style></attributes>' +
            hidden(36, 'whole') +
            '<note><rest/><duration>36</duration><voice>1</voice></note>',
          hiddenMeasure(36),
        ],
        THREE_FOUR,
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toEqual({
      visualDuration: { base: 'whole' },
    })
    expect(warnings.map((w) => [w.code, w.element, w.attribute])).toEqual([
      drawnAnyway,
      ['redundant:rest', 'rest', undefined],
    ])
  })

  // Some exporters write the first measure of a multi-measure rest twice. The
  // second writing is dropped, so the hidden rests are what is left to draw it.
  test('stays drawn where a drawn rest repeats it in a multi-measure rest', () => {
    const { mnx, warnings } = convertValid(
      measures([
        '<attributes><measure-style><multiple-rest>2</multiple-rest></measure-style></attributes>' +
          hidden(24, 'half') +
          hidden(24, 'half') +
          '<note><rest/><duration>48</duration><voice>1</voice></note>',
        hiddenMeasure(48),
      ]),
    )

    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.content).toMatchObject([
      { rest: {} },
      { rest: {} },
    ])
    expect(warnings.map((w) => [w.code, w.element, w.attribute])).toEqual([
      drawnAnyway,
      drawnAnyway,
      ['redundant:rest', 'rest', undefined],
    ])
  })
})
