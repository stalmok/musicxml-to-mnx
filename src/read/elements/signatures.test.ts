import { describe, expect, test } from 'vitest'
import { readFailure, readValid } from '../../../tests/support/read.js'
import { NOTE, score } from '../../../tests/support/musicxml.js'
import { convertValid } from '../../../tests/support/convert.js'
import { MusicXMLError } from '../../errors.js'
import { parseXmlRoot } from '../../xml/parse.js'
import { timesInForce } from './signatures.js'
import { WarningCollector } from '../shared/collector.js'

function read(source: string) {
  const warnings = new WarningCollector()
  const result = readValid(source, warnings)
  return { score: result, warnings: warnings.list() }
}

// MNX states a time signature at the start of a measure only. MusicXML can
// state one at any point, and one stated after a measure's notes is how some
// sources write a change that takes effect at the next barline.
describe('a time signature stated after the measure start', () => {
  const timed = (beats: number) =>
    `<attributes><time><beats>${String(beats)}</beats><beat-type>4</beat-type></time></attributes>`
  const note = (duration: number | string, voice = 1) =>
    '<note><pitch><step>C</step><octave>4</octave></pitch>' +
    `<duration>${String(duration)}</duration><voice>${String(voice)}</voice></note>`
  const part = (...measures: string[]) =>
    score(
      '<part id="P1">' +
        measures
          .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
          .join('') +
        '</part>',
    )
  const opening = '<attributes><divisions>12</divisions></attributes>'

  test('takes effect at the next measure when stated after the notes', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(24) + timed(3), note(36)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 3, unit: 4 },
    ])
    expect(warnings).toEqual([])
  })

  test("is the next measure's own when the measure states none before it", () => {
    const { score: result, warnings } = read(part(opening + note(24) + timed(3), note(36)))

    expect(result.globalMeasures.map((m) => m.time)).toEqual([undefined, { count: 3, unit: 4 }])
    expect(warnings).toEqual([])
  })

  // A statement after a <backup> to the start stands where the measure
  // begins, so the notes written before it are measured against it too.
  test('measures the rests written before a statement at the start against it', () => {
    const rest = (voice: number) =>
      `<note><rest/><duration>36</duration><voice>${String(voice)}</voice><type>whole</type></note>`
    const second = (body: string) =>
      read(part(opening + timed(4) + note(48), body)).score.parts[0]?.measures[1]
    const before = second(rest(1) + back(36) + timed(3) + rest(2))
    const after = second(timed(3) + rest(1) + back(36) + rest(2))

    expect(before).toEqual(after)
  })

  test('adds nothing when it restates the time signature in force', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(24) + timed(2), note(24)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([{ count: 2, unit: 4 }, undefined])
    expect(warnings).toEqual([])
  })

  test('adds nothing when the next measure restates it', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(24) + timed(3), timed(3) + note(36)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 3, unit: 4 },
    ])
    expect(warnings).toEqual([])
  })

  test('reports a change partway through a measure and converts it at the next', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(12) + '\n' + timed(3) + note(12), note(36)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 3, unit: 4 },
    ])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        element: 'time',
        message: expect.stringMatching(/partway through .* It is converted at the next measure\.$/),
        context: { part: 'P1', measure: 1, line: 2 },
      }),
    ])
  })

  // A rest with no written value lasting the measure is the measure's rest.
  // One lasting the late time signature's length is not, since the measure
  // is still the one it opens with.
  test('measures a rest after it against the time signature the measure opens with', () => {
    const rest = (duration: number) =>
      `<note><rest/><duration>${String(duration)}</duration><voice>2</voice></note>`
    const { score: result, warnings } = read(
      part(
        opening +
          timed(4) +
          note(12) +
          timed(3) +
          note(36) +
          '<backup><duration>48</duration></backup>' +
          rest(36) +
          rest(12),
        note(36),
      ),
    )

    const resting = result.parts[0]?.measures[0]?.sequences[1]
    expect(resting?.fullMeasure).toBeUndefined()
    expect(resting?.content).toHaveLength(2)
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:mid-measure-time'])
  })

  // The cursor is back inside the measure, although every note in it is read.
  test('takes a statement after a <backup> into the measure as partway through', () => {
    const { warnings } = read(
      part(
        opening + timed(2) + note(24) + '<backup><duration>12</duration></backup>' + timed(3),
        note(36),
      ),
    )

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringContaining('partway through'),
      }),
    ])
  })

  test('carries a change of glyph alone to the next measure', () => {
    const common =
      '<attributes><time symbol="common"><beats>4</beats><beat-type>4</beat-type></time>' +
      '</attributes>'
    const { score: result } = read(part(opening + timed(4) + note(48) + common, note(48)))

    expect(result.globalMeasures[1]?.time).toEqual({ count: 4, unit: 4, display: 'common' })
  })

  test('reports a change partway through a measure when the next restates it', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(12) + timed(3) + note(12), timed(3) + note(36)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 3, unit: 4 },
    ])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringMatching(/partway through .* It is converted at the next measure\.$/),
        context: expect.objectContaining({ measure: 1 }),
      }),
    ])
  })

  test('reports one the next measure replaces with its own', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(24) + timed(3), timed(4) + note(48)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 4, unit: 4 },
    ])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringMatching(
          /at the end of .* The next measure states its own, so it is not converted\.$/,
        ),
        context: expect.objectContaining({ measure: 1 }),
      }),
    ])
  })

  test('reports one stated after the notes of the last measure', () => {
    const { warnings } = read(part(opening + timed(2) + note(24) + timed(3)))

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringContaining(
          'This is the last measure of the part, so it is not converted.',
        ),
        context: expect.objectContaining({ measure: 1 }),
      }),
    ])
  })

  test('reports one a later statement in the same measure replaces', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(12) + timed(3) + note(12) + timed(4), note(48)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 4, unit: 4 },
    ])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringContaining(
          'A later one in this measure replaces it, so it is not converted.',
        ),
      }),
    ])
  })

  test('does not carry one a later senza misura in the same measure replaces', () => {
    const { score: result, warnings } = read(
      part(
        opening +
          timed(2) +
          note(12) +
          timed(3) +
          note(12) +
          '<attributes><time><senza-misura/></time></attributes>',
        note(24),
      ),
    )

    expect(result.globalMeasures[0]?.time).toEqual({ count: 2, unit: 4 })
    expect(result.globalMeasures[1]?.time).toBeUndefined()
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringContaining('A later one in this measure replaces it'),
      }),
      expect.objectContaining({
        code: 'unrepresentable:senza-misura',
        // The measure it is written in opens with a meter and keeps it; the
        // unmetered music starts at the measure after.
        message: expect.stringContaining('converted with the time signature in force'),
      }),
    ])
  })

  // The measure states no meter of its own, so MNX keeps the one before it in
  // force over it. What the unmetered statement costs is measured against
  // that, not against the measure's own silence.
  test('reports senza misura in a measure keeping the meter before it', () => {
    const { score: result, warnings } = read(
      part(
        opening + timed(2) + note(24),
        note(24) + '<attributes><time><senza-misura/></time></attributes>',
        note(24),
      ),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      undefined,
      undefined,
    ])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:senza-misura'])
    expect(warnings[0]?.message).toContain('converted with the time signature in force')
  })

  test('reports a restatement partway through after one at the end of the measure', () => {
    const { warnings } = read(
      part(
        opening +
          timed(2) +
          note(24) +
          timed(3) +
          '<backup><duration>24</duration></backup>' +
          note(12, 2) +
          timed(3) +
          note(12, 2),
        note(36),
      ),
    )

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringContaining('partway through'),
      }),
    ])
  })

  test('keeps a restatement partway through over one at the end of the measure', () => {
    const { warnings } = read(
      part(
        opening +
          timed(2) +
          note(12) +
          timed(3) +
          '<backup><duration>12</duration></backup>' +
          note(24, 2) +
          timed(3),
        note(36),
      ),
    )

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringContaining('partway through'),
      }),
    ])
  })

  test('names the first of two restatements at the same point', () => {
    const { warnings } = read(
      part(
        opening +
          timed(2) +
          note(12) +
          '\n' +
          timed(3) +
          '<backup><duration>12</duration></backup>' +
          note(12, 2) +
          '\n' +
          timed(3) +
          note(12, 2),
        note(36),
      ),
    )

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        context: { part: 'P1', measure: 1, line: 2 },
      }),
    ])
  })

  // The first staff's is senza misura, which MNX cannot state, so the change
  // is the second staff's.
  test('names the time signature of a block that MNX can state', () => {
    const { warnings } = read(
      part(
        '<attributes><divisions>12</divisions><staves>2</staves></attributes>' +
          timed(2) +
          note(12) +
          '<attributes><time number="1"><senza-misura/></time>\n' +
          '<time number="2"><beats>3</beats><beat-type>4</beat-type></time></attributes>' +
          note(12),
        note(36),
      ),
    )

    expect(warnings.filter((w) => w.code === 'unrepresentable:mid-measure-time')).toEqual([
      expect.objectContaining({ context: { part: 'P1', measure: 1, line: 2 } }),
    ])
  })

  test('carries one equal to a time signature the start of the measure did not convert', () => {
    const { score: result } = read(
      part(
        opening + timed(2) + note(24) + '<backup><duration>24</duration></backup>' + timed(3),
        note(24) + timed(3),
        note(36),
      ),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      undefined,
      { count: 3, unit: 4 },
    ])
  })

  test('carries nothing when the last statement returns to the time signature in force', () => {
    const { score: result, warnings } = read(
      part(opening + timed(2) + note(12) + timed(3) + note(6) + timed(2) + note(6), note(24)),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([{ count: 2, unit: 4 }, undefined])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-time',
        message: expect.stringContaining('A later one in this measure replaces it'),
      }),
    ])
  })

  test("takes a statement at the start of the measure after a backup as the measure's own", () => {
    const { score: result, warnings } = read(
      part(
        opening + note(24) + '<backup><duration>24</duration></backup>' + timed(2) + note(24, 2),
      ),
    )

    expect(result.globalMeasures[0]?.time).toEqual({ count: 2, unit: 4 })
    expect(warnings).toEqual([])
  })

  describe('stated twice at the start of the measure', () => {
    const twice = (second: string) =>
      opening + timed(2) + note(24) + '<backup><duration>24</duration></backup>\n' + second

    test('keeps the first and reports a different second one', () => {
      const { score: result, warnings } = read(part(twice(timed(3) + note(24, 2)), note(24)))

      expect(result.globalMeasures.map((m) => m.time)).toEqual([{ count: 2, unit: 4 }, undefined])
      expect(warnings).toEqual([
        expect.objectContaining({
          code: 'inconsistent:time',
          element: 'time',
          message: expect.stringContaining('The later one is not converted.'),
          context: { part: 'P1', measure: 1, line: 2 },
        }),
      ])
    })

    test('says nothing when the second restates the first', () => {
      const { warnings } = read(part(twice(timed(2) + note(24, 2))))

      expect(warnings).toEqual([])
    })

    test('reports a second meter stated for the only staff there is', () => {
      const numbered =
        '<attributes><time number="1"><beats>3</beats><beat-type>4</beat-type></time></attributes>'
      const { score: result, warnings } = read(part(twice(numbered + note(24, 2)), note(24)))

      expect(result.globalMeasures[0]?.time).toEqual({ count: 2, unit: 4 })
      expect(warnings.map((w) => w.code)).toEqual(['inconsistent:time'])
    })

    // A rest with no written value lasting the measure is the measure's rest,
    // so it shows which time signature the next measure is read against.
    test('reads the next measure against the one converted', () => {
      const rest = '<note><rest/><duration>24</duration><voice>1</voice></note>'
      const { score: result } = read(part(twice(timed(3) + note(24, 2)), rest))

      expect(result.parts[0]?.measures[1]?.sequences[0]?.fullMeasure).toBeDefined()
    })

    test('reads the next measure against a late one stated before the restatement', () => {
      const rest = '<note><rest/><duration>36</duration><voice>1</voice></note>'
      const { score: result } = read(
        part(
          opening +
            timed(2) +
            note(24) +
            timed(3) +
            '<backup><duration>24</duration></backup>' +
            timed(2) +
            note(24, 2),
          rest,
        ),
      )

      expect(result.globalMeasures.map((m) => m.time)).toEqual([
        { count: 2, unit: 4 },
        { count: 3, unit: 4 },
      ])
      expect(result.parts[0]?.measures[1]?.sequences[0]?.fullMeasure).toBeDefined()
    })

    test('reports one following senza misura', () => {
      const unmetered = '<attributes><time><senza-misura/></time></attributes>'
      const { score: result, warnings } = read(
        part(
          opening + unmetered + note(24) + '<backup><duration>24</duration></backup>' + timed(3),
        ),
      )

      expect(result.globalMeasures[0]?.time).toBeUndefined()
      expect(warnings.map((w) => w.code)).toEqual([
        'unrepresentable:senza-misura',
        'inconsistent:time',
      ])
    })
  })

  // A 3:2 quarter written short of its ratio, which the silence after it to
  // the barline completes. How much silence there is depends on the measure's
  // own time signature, not on the one stated late for the next measure.
  const shortTriplet =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration>' +
    '<voice>1</voice><type>quarter</type><time-modification><actual-notes>3</actual-notes>' +
    '<normal-notes>2</normal-notes><normal-type>eighth</normal-type></time-modification>' +
    '<notations><tuplet type="start" bracket="no"/><tuplet type="stop"/></notations></note>'

  test("measures the silence to the barline against the measure's own time signature", () => {
    const { warnings } = read(
      part(opening + timed(3) + note(24) + shortTriplet + timed(2), note(24)),
    )

    expect(warnings).toEqual([])
  })

  // The second part states no time signature, so its barline is the one the
  // first part's measure opens with.
  const untimedBeside = (first: string) =>
    score(
      `<part id="P1"><measure number="1">${opening + first}</measure>` +
        `<measure number="2">${note(24)}</measure></part>` +
        `<part id="P2"><measure number="1">${opening + note(24) + shortTriplet}</measure>` +
        `<measure number="2">${note(24)}</measure></part>`,
    )

  test('measures a part stating no time signature against the one the score opens with', () => {
    const { warnings } = read(untimedBeside(timed(3) + note(36) + timed(2)))

    expect(warnings).toEqual([])
  })

  // A figured bass states a <duration> but does not move the cursor.
  test('measures an untimed part against a time signature stated after a figured bass', () => {
    const { warnings } = read(
      untimedBeside(
        '<figured-bass><figure><figure-number>6</figure-number></figure>' +
          '<duration>12</duration></figured-bass>' +
          timed(3) +
          note(36),
      ),
    )

    expect(warnings.map((w) => [w.code, w.element])).toEqual([
      ['unrepresentable:element', 'figured-bass'],
    ])
  })

  test('measures an untimed part against the metered one of two per-staff time signatures', () => {
    const { warnings } = read(
      untimedBeside(
        '<attributes><staves>2</staves><time number="1"><senza-misura/></time>' +
          '<time number="2"><beats>3</beats><beat-type>4</beat-type></time></attributes>' +
          note(36),
      ),
    )

    expect(warnings.map((w) => w.code)).toEqual([
      'unrepresentable:per-staff-time',
      'unrepresentable:senza-misura',
    ])
  })

  test('takes a <forward> as the start of the music when reading ahead', () => {
    const { warnings } = read(
      untimedBeside(timed(3) + '<forward><duration>36</duration></forward>' + timed(2)),
    )

    expect(warnings).toEqual([])
  })

  test('does not take a grace note as the start of the music when reading ahead', () => {
    const grace =
      '<note><grace/><pitch><step>D</step><octave>4</octave></pitch>' +
      '<voice>1</voice><type>eighth</type></note>'
    const { warnings } = read(untimedBeside(grace + timed(3) + note(36)))

    expect(warnings).toEqual([])
  })

  // The second part states no time signature, so its second measure runs to
  // the barline the first part's second measure opens with.
  const untimedBesideNext = (first: string, length: number) =>
    score(
      `<part id="P1"><measure number="1">${opening + first}</measure>` +
        `<measure number="2">${note(24)}</measure></part>` +
        `<part id="P2"><measure number="1">${opening + note(length)}</measure>` +
        `<measure number="2">${note(24) + shortTriplet}</measure></part>`,
    )
  const back = (duration: number | string) =>
    `<backup><duration>${String(duration)}</duration></backup>`
  // A read's measures and warnings, or the refusal it ends in. The second
  // part's second measure runs past 2/4, so a read settling that time
  // signature there is refused.
  const outcome = (source: string) => {
    try {
      const { score: result, warnings } = read(source)
      return { measures: result.globalMeasures, codes: warnings.map((w) => w.code) }
    } catch (error) {
      if (error instanceof MusicXMLError) return error.detail
      throw error
    }
  }

  test.each([36, '36.0'])(
    'reads ahead a second statement at the start, after a <backup> of %s, as the first one stands',
    (backup) => {
      const { score: result, warnings } = read(
        untimedBesideNext(timed(3) + note(36) + back(backup) + timed(2) + note(36, 2), 36),
      )

      expect(result.globalMeasures.map((m) => m.time)).toEqual([{ count: 3, unit: 4 }, undefined])
      expect(warnings.map((w) => w.code)).toEqual(['inconsistent:time'])
    },
  )

  test('reads ahead a late statement before a restatement at the start', () => {
    const { score: result, warnings } = read(
      untimedBesideNext(timed(2) + note(24) + timed(3) + back(24) + timed(2) + note(24, 2), 24),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 3, unit: 4 },
    ])
    expect(warnings).toEqual([])
  })

  test('reads ahead a late statement before the first one at the start', () => {
    const { score: result, warnings } = read(
      untimedBesideNext(note(24) + timed(3) + back(24) + timed(2) + note(24, 2), 24),
    )

    expect(result.globalMeasures.map((m) => m.time)).toEqual([
      { count: 2, unit: 4 },
      { count: 3, unit: 4 },
    ])
    expect(warnings).toEqual([])
  })

  test('reads ahead a statement after a <forward> as late', () => {
    const { warnings } = read(
      untimedBesideNext(timed(2) + '<forward><duration>24</duration></forward>' + timed(3), 24),
    )

    expect(warnings).toEqual([])
  })

  test('reads ahead a chord as one step of the cursor', () => {
    const chord =
      '<note><chord/><pitch><step>E</step><octave>4</octave></pitch>' +
      '<duration>36</duration><voice>1</voice></note>'
    const { warnings } = read(
      untimedBesideNext(timed(3) + note(36) + chord + back(36) + timed(2) + note(36, 2), 36),
    )

    expect(warnings.map((w) => w.code)).toEqual(['inconsistent:time'])
  })

  test('reads ahead a <backup> past the start as reaching the start', () => {
    const { warnings } = read(
      untimedBesideNext(timed(3) + note(36) + back(48) + timed(2) + note(36, 2), 36),
    )

    expect(warnings.map((w) => w.code)).toEqual(['inconsistent:backup', 'inconsistent:time'])
  })

  test('reads ahead a note written after a <backup> past the start as moving on from the start', () => {
    const { warnings } = read(
      untimedBesideNext(timed(2) + note(24) + back(48) + note(24, 2) + timed(3), 24),
    )

    expect(warnings.map((w) => w.code)).toEqual(['inconsistent:backup'])
  })

  test.each([
    ['24', '24'],
    ['24.0', '24'],
  ])('reads ahead a <backup> in the divisions stated before it: %s, %s', (divisions, backup) => {
    const { warnings } = read(
      score(
        `<part id="P1"><measure number="1">${opening + timed(2) + note(24)}` +
          `<attributes><divisions>${divisions}</divisions></attributes>` +
          `<backup><duration>${backup}</duration></backup>${timed(3)}</measure>` +
          `<measure number="2">${note(72)}</measure></part>` +
          `<part id="P2"><measure number="1">${opening + note(24)}</measure>` +
          `<measure number="2">${note(24) + shortTriplet}</measure></part>`,
      ),
    )

    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:mid-measure-time'])
  })

  test('reads ahead a note with no <duration> as lasting its written value', () => {
    const half =
      '<note><pitch><step>C</step><octave>4</octave></pitch><voice>1</voice><type>half</type></note>'
    const { warnings } = read(untimedBesideNext(timed(2) + half + timed(3), 24))

    expect(warnings).toEqual([])
  })

  // A <backup> of a half after a dotted half leaves the cursor past the start
  // only when the dot is counted.
  test('reads ahead a dotted note with no <duration> as lasting its dotted value', () => {
    const dottedHalf = (duration: string) =>
      `<note><pitch><step>C</step><octave>4</octave></pitch>${duration}` +
      '<voice>1</voice><type>half</type><dot/></note>'
    const first = (duration: string) =>
      outcome(untimedBesideNext(timed(3) + dottedHalf(duration) + back(24) + timed(2), 36))
    const stated = first('<duration>36</duration>')

    expect(stated).toEqual(expect.stringContaining('past the 2/4'))
    expect(first('')).toEqual(stated)
  })

  test('reads ahead a rest with no <duration> as lasting its written value', () => {
    const half = '<note><rest/><voice>1</voice><type>half</type></note>'
    const { warnings } = read(untimedBesideNext(timed(2) + half + timed(3), 24))

    expect(warnings).toEqual([])
  })

  // A bar of silence is drawn as a whole rest in any meter, so a rest marked
  // as the measure's lasts what the time signature states. A <backup> of the
  // measure's length after it returns to the start only where it does.
  test("reads ahead a measure's rest with no <duration> as lasting the measure", () => {
    const whole = (stated: string) =>
      `<note><rest measure="yes"/>${stated}<voice>1</voice><type>whole</type></note>`
    const first = (stated: string) =>
      outcome(untimedBesideNext(timed(3) + whole(stated) + back(36) + timed(2), 36))

    expect(first('')).toEqual(first('<duration>36</duration>'))
  })

  // With no time signature in force, the written value is all there is.
  test("reads ahead a measure's rest with no <duration> and no time as its written value", () => {
    const half = (duration: string) =>
      `<note><rest measure="yes"/>${duration}<voice>1</voice><type>half</type></note>`
    const first = (duration: string) => read(untimedBesideNext(half(duration) + timed(3), 24))
    const stated = first('<duration>24</duration>')
    const unstated = first('')

    expect(unstated.score.globalMeasures).toEqual(stated.score.globalMeasures)
    expect(unstated.warnings.map((w) => w.code)).toEqual(stated.warnings.map((w) => w.code))
  })

  // The reader drops an extra rest over the measure rest, and still passes
  // over it from the measure start. The read-ahead counts it the same way.
  test('reads ahead a dropped extra rest with no <duration> as the reader passes over it', () => {
    const measureRest = '<note><rest measure="yes"/><duration>24</duration><voice>1</voice></note>'
    const extra = (duration: string) =>
      `<note><rest/>${duration}<voice>1</voice><type>quarter</type></note>`
    const forward = '<forward><duration>12</duration></forward>'
    const first = (duration: string) =>
      read(
        untimedBesideNext(
          timed(2) + measureRest + back(48) + extra(duration) + forward + timed(3),
          24,
        ),
      )
    const stated = first('<duration>12</duration>')
    const unstated = first('')

    expect(unstated.score.globalMeasures).toEqual(stated.score.globalMeasures)
    expect(unstated.warnings.map((w) => w.code)).toEqual(stated.warnings.map((w) => w.code))
  })

  test.each(['actual-notes', 'normal-notes'])(
    'reads ahead a <%s> of 0, which the part reader refuses',
    (name) => {
      const zero =
        '<note><pitch><step>C</step><octave>4</octave></pitch><voice>1</voice>' +
        '<type>eighth</type><time-modification><actual-notes>3</actual-notes>' +
        '<normal-notes>2</normal-notes></time-modification></note>'
      const source = untimedBesideNext(
        timed(2) + zero.replace(new RegExp(`(<${name}>)\\d`), '$10') + timed(3),
        24,
      )

      expect(() => read(source)).toThrow(MusicXMLError)
    },
  )

  test('reads ahead a grace note stating a <duration> as taking no time', () => {
    const grace =
      '<note><grace/><pitch><step>D</step><octave>4</octave></pitch><duration>24</duration>' +
      '<voice>1</voice><type>eighth</type></note>'
    const error = readFailure(untimedBesideNext(timed(2) + grace + timed(3) + note(24), 24))

    expect(error.detail).toContain('past the 2/4')
    expect(error.path).toEqual(['score-partwise', 'part P2', 'measure 2'])
  })

  test.each(['0', '-3000000000000000'])(
    'reads ahead past a <divisions> of %s, which the part reader refuses',
    (written) => {
      const divisions = `<attributes><divisions>${written}</divisions></attributes>`

      expect(readFailure(untimedBesideNext(divisions + timed(3) + note(36), 36)).message).toContain(
        `<divisions> is ${written}, outside the range`,
      )
    },
  )

  test('reads ahead a broken time signature as stating none', () => {
    const composite =
      '<attributes><time><beats>3</beats><beat-type>4</beat-type>' +
      '<beats>2</beats><beat-type>4</beat-type></time></attributes>'

    const failure = readFailure(untimedBesideNext(timed(3) + note(36) + composite, 36))

    expect(failure.message).toMatch(/composite time signature/)
    expect(failure.path).toEqual(['score-partwise', 'part P1', 'measure 1'])
  })

  // MNX cannot state that a measure is unmetered, so the time signature
  // before it stays in force there, and that barline is the one the silence
  // after a bracket runs to.
  test('measures a senza misura measure against the time signature in force before it', () => {
    const { score: result, warnings } = read(
      part(
        opening + timed(3) + note(36),
        '<attributes><time><senza-misura/></time></attributes>' + note(24) + shortTriplet,
      ),
    )
    const content = result.parts[0]?.measures[1]?.sequences[0]?.content

    const bracket = content?.[1]

    expect(bracket?.kind === 'tuplet' && bracket.content.map((item) => item.kind)).toEqual([
      'event',
      'space',
    ])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:senza-misura'])
  })

  test('converts to legal MNX', () => {
    convertValid(part(opening + timed(2) + note(12) + timed(3) + note(12), note(36)))
  })
})

// MNX states a key signature at the start of a measure only, as it does a
// time signature.
describe('a key signature stated after the measure start', () => {
  const keyed = (fifths: number) =>
    `<attributes><key><fifths>${String(fifths)}</fifths></key></attributes>`
  const note = (duration: number | string, voice = 1) =>
    '<note><pitch><step>C</step><octave>4</octave></pitch>' +
    `<duration>${String(duration)}</duration><voice>${String(voice)}</voice></note>`
  const measures = (...bodies: string[]) =>
    bodies.map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`).join('')
  const part = (...bodies: string[]) => score(`<part id="P1">${measures(...bodies)}</part>`)
  const opening =
    '<attributes><divisions>12</divisions>' +
    '<time><beats>2</beats><beat-type>4</beat-type></time></attributes>'

  test('takes effect at the next measure when stated after the notes', () => {
    const { score: result, warnings } = read(
      part(opening + keyed(0) + note(24) + keyed(2), note(24)),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, { fifths: 2 }])
    expect(warnings).toEqual([])
  })

  test('adds nothing when it restates the key in force', () => {
    const { score: result, warnings } = read(
      part(opening + keyed(2) + note(24) + keyed(2), note(24)),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 2 }, undefined])
    expect(warnings).toEqual([])
  })

  test('adds nothing when the next measure restates it', () => {
    const { score: result, warnings } = read(
      part(opening + keyed(0) + note(24) + keyed(2), keyed(2) + note(24)),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, { fifths: 2 }])
    expect(warnings).toEqual([])
  })

  test('reports a change partway through a measure and converts it at the next', () => {
    const { score: result, warnings } = read(
      part(opening + keyed(0) + note(12) + '\n' + keyed(2) + note(12), note(24)),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, { fifths: 2 }])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        element: 'key',
        message: expect.stringMatching(
          /^A key signature is stated partway through .* It is converted at the next measure\.$/,
        ),
        context: { part: 'P1', measure: 1, line: 2 },
      }),
    ])
  })

  test('reports one the next measure replaces with its own', () => {
    const { score: result, warnings } = read(
      part(opening + keyed(0) + note(24) + keyed(2), keyed(-1) + note(24)),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, { fifths: -1 }])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        message: expect.stringMatching(
          /at the end of .* The next measure states its own, so it is not converted\.$/,
        ),
        context: expect.objectContaining({ measure: 1 }),
      }),
    ])
  })

  test('reports one stated after the notes of the last measure', () => {
    const { warnings } = read(part(opening + keyed(0) + note(24) + keyed(2)))

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        message: expect.stringContaining(
          'This is the last measure of the part, so it is not converted.',
        ),
      }),
    ])
  })

  test('reports one a later statement in the same measure replaces', () => {
    const { score: result, warnings } = read(
      part(opening + keyed(0) + note(12) + keyed(2) + note(12) + keyed(3), note(24)),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, { fifths: 3 }])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        message: expect.stringContaining(
          'A later one in this measure replaces it, so it is not converted.',
        ),
      }),
    ])
  })

  test('does not carry one a later non-traditional key in the same measure replaces', () => {
    const { score: result, warnings } = read(
      part(
        opening +
          keyed(0) +
          note(12) +
          keyed(2) +
          note(12) +
          '<attributes><key><key-step>F</key-step><key-alter>1</key-alter></key></attributes>',
        note(24),
      ),
    )

    expect(result.globalMeasures[1]?.key).toBeUndefined()
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        message: expect.stringContaining('A later one in this measure replaces it'),
      }),
      expect.objectContaining({ code: 'unrepresentable:non-traditional-key' }),
    ])
  })

  // The cursor is back inside the measure, although every note in it is read.
  test('takes a statement after a <backup> into the measure as partway through', () => {
    const { warnings } = read(
      part(
        opening + keyed(0) + note(24) + '<backup><duration>12</duration></backup>' + keyed(2),
        note(24),
      ),
    )

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        message: expect.stringContaining('partway through'),
      }),
    ])
  })

  // The two statements are one change, written once for each voice. The
  // second stands partway through the measure, so the change is a loss.
  test('reports a restatement partway through after one at the end of the measure', () => {
    const { score: result, warnings } = read(
      part(
        opening +
          keyed(0) +
          note(24) +
          keyed(2) +
          '<backup><duration>24</duration></backup>' +
          note(12, 2) +
          keyed(2) +
          note(12, 2),
        note(24),
      ),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, { fifths: 2 }])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        message: expect.stringMatching(/partway through .* It is converted at the next measure\.$/),
      }),
    ])
  })

  test('carries one stated after a non-traditional key in the same measure', () => {
    const { score: result, warnings } = read(
      part(
        opening +
          keyed(0) +
          note(24) +
          '<attributes><key><key-step>F</key-step><key-alter>1</key-alter>' +
          '<key-accidental>sharp</key-accidental></key></attributes>' +
          keyed(2),
        note(24),
      ),
    )

    expect(result.globalMeasures[1]?.key).toEqual({ fifths: 2 })
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:non-traditional-key'])
  })

  // A second key at the start of a measure is not converted, so the key in
  // force is still the first one.
  test('carries one equal to a key the start of the measure did not convert', () => {
    const { score: result } = read(
      part(
        opening + keyed(0) + note(24) + '<backup><duration>24</duration></backup>' + keyed(2),
        note(24) + keyed(2),
        note(24),
      ),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([
      { fifths: 0 },
      undefined,
      { fifths: 2 },
    ])
  })

  test('carries nothing when the last statement returns to the key in force', () => {
    const { score: result, warnings } = read(
      part(opening + keyed(0) + note(12) + keyed(2) + note(6) + keyed(0) + note(6), note(24)),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, undefined])
    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'unrepresentable:mid-measure-key',
        message: expect.stringContaining('A later one in this measure replaces it'),
      }),
    ])
  })

  test("takes a statement at the start of the measure after a backup as the measure's own", () => {
    const { score: result, warnings } = read(
      part(
        opening + note(24) + '<backup><duration>24</duration></backup>' + keyed(2) + note(24, 2),
      ),
    )

    expect(result.globalMeasures[0]?.key).toEqual({ fifths: 2 })
    expect(warnings).toEqual([])
  })

  describe('stated twice at the start of the measure', () => {
    const twice = (first: string, second: string) =>
      opening + first + note(24) + '<backup><duration>24</duration></backup>\n' + second

    test('keeps the first and reports a different second one', () => {
      const { score: result, warnings } = read(part(twice(keyed(0), keyed(2)), note(24)))

      expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, undefined])
      expect(warnings).toEqual([
        expect.objectContaining({
          code: 'inconsistent:key',
          element: 'key',
          message: expect.stringContaining('The later one is not converted.'),
          context: { part: 'P1', measure: 1, line: 2 },
        }),
      ])
    })

    test('says nothing when the second restates the first', () => {
      const { warnings } = read(part(twice(keyed(2), keyed(2))))

      expect(warnings).toEqual([])
    })

    // A number tells several staves apart, and a part written on one staff
    // has nothing to tell apart, so a second statement naming staff 1 is a
    // second statement for the part.
    test('reports a second one stated for the only staff there is', () => {
      const numbered = '<attributes><key number="1"><fifths>2</fifths></key></attributes>'
      const { score: result, warnings } = read(part(twice(keyed(0), numbered), note(24)))

      expect(result.globalMeasures[0]?.key).toEqual({ fifths: 0 })
      expect(warnings.map((w) => w.code)).toEqual(['inconsistent:key'])
    })

    test('reports one following a key MNX cannot carry', () => {
      const nonTraditional =
        '<attributes><key><key-step>F</key-step><key-alter>1</key-alter></key></attributes>'
      const { score: result, warnings } = read(part(twice(nonTraditional, keyed(2))))

      expect(result.globalMeasures[0]?.key).toBeUndefined()
      expect(warnings.map((w) => w.code)).toEqual([
        'unrepresentable:non-traditional-key',
        'inconsistent:key',
      ])
    })
  })

  // Two sharps written read back as C major, which is the key in force.
  test('adds nothing when a transposing part restates its written key', () => {
    const B_FLAT = '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>'
    const { score: result, warnings } = read(
      part(
        opening.replace('</attributes>', `${B_FLAT}</attributes>`) +
          keyed(2) +
          note(12) +
          keyed(2) +
          note(12),
        note(24),
      ),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, undefined])
    expect(warnings).toEqual([])
  })

  // Written a major second above what it sounds, so five flats written read
  // back as seven flats of concert key: the five sharps the other part states,
  // spelled the other way.
  test('carries the concert key of a transposing part, and settles its flip', () => {
    const B_FLAT = '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>'
    const { score: result, warnings } = read(
      score(
        `<part id="P1">${measures(opening + keyed(0) + note(24), keyed(5) + note(24))}</part>` +
          '<part id="P2">' +
          measures(
            opening.replace('</attributes>', `${B_FLAT}</attributes>`) +
              keyed(2) +
              note(24) +
              keyed(-5),
            note(24),
          ) +
          '</part>',
      ),
    )

    expect(result.globalMeasures.map((m) => m.key)).toEqual([{ fifths: 0 }, { fifths: 5 }])
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBeDefined()
    expect(warnings).toEqual([])
  })

  test('converts to legal MNX', () => {
    convertValid(part(opening + keyed(0) + note(12) + keyed(2) + note(12), note(24)))
  })
})

// A part avoids a signature of more than seven sharps or flats by writing
// the enharmonic one: five sharps of concert key are written for a B-flat
// instrument as five flats rather than the seven sharps its transposition
// asks for. Read back, that gives a concert key twelve fifths from the
// score's, which is the same key spelled the other way. MNX states where
// the part flips, so the score keeps one key and nothing is lost.
describe('a part that flips its key signature enharmonically', () => {
  /** A part in `fifths`, transposing by `transpose` where it states one. */
  const keyed = (id: string, fifths: number, transpose = '') =>
    `<part id="${id}"><measure number="1"><attributes>` +
    `<key><fifths>${String(fifths)}</fifths></key>${transpose}` +
    `</attributes>${NOTE}</measure></part>`

  /** Written a major second above what it sounds. */
  const B_FLAT = '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>'
  /** Written a minor third below what it sounds. */
  const E_FLAT = '<transpose><diatonic>2</diatonic><chromatic>3</chromatic></transpose>'

  test('states where it flips, and reports no disagreement', () => {
    const { score: result, warnings } = read(score(keyed('P1', 5) + keyed('P2', -5, B_FLAT)))

    expect(result.globalMeasures[0]?.key).toEqual({ fifths: 5 })
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings).toEqual([])
  })

  // A concert part states the score's key in the score's spelling, so its
  // key is settled first wherever it stands in the file.
  test('states where it flips when it comes before the concert part', () => {
    const { score: result, warnings } = read(score(keyed('P1', -5, B_FLAT) + keyed('P2', 5)))

    expect(result.globalMeasures[0]?.key).toEqual({ fifths: 5 })
    expect(result.parts[0]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings).toEqual([])
  })

  // A drum part's key says nothing about pitch, so it does not settle the
  // score's key before the trumpet.
  test('settles a transposing part before a part that strikes a kit', () => {
    const drums =
      '<part id="P2"><measure number="1"><attributes><key><fifths>0</fifths></key>' +
      '<clef><sign>percussion</sign></clef></attributes>' +
      '<note><unpitched><display-step>C</display-step><display-octave>5</display-octave>' +
      '</unpitched><duration>4</duration><type>quarter</type></note></measure></part>'
    const { score: result, warnings } = read(score(keyed('P1', 1, B_FLAT) + drums))

    expect(result.globalMeasures[0]?.key).toEqual({ fifths: -1 })
    expect(
      warnings
        .filter((w) => w.code === 'unrepresentable:cross-part-key')
        .map((w) => w.context.part),
    ).toEqual(['P2'])
  })

  // A concert part and a transposing part in different keys: the concert
  // part's key is converted, and the transposing part is the one reported.
  test('converts the concert part’s key where a transposing part before it disagrees', () => {
    const { score: result, warnings } = read(score(keyed('P1', 3, B_FLAT) + keyed('P2', 0)))

    expect(result.globalMeasures[0]?.key).toEqual({ fifths: 0 })
    expect(warnings.map((w) => [w.code, w.context.part])).toEqual([
      ['unrepresentable:cross-part-key', 'P1'],
    ])
  })

  // The part named is one of those that disagree, and either can be the one
  // drawn in a key it does not state, so the message does not say which.
  test('says a part is drawn in a key it does not state, not which key is kept', () => {
    const { warnings } = read(score(keyed('P1', 3, B_FLAT) + keyed('P2', 0)))

    expect(warnings[0]?.message).toBe(
      'The parts of this score are in different keys, and MNX states one key for the ' +
        'score, so a part is drawn in a key its source does not state.',
    )
  })

  // The point is measured in the fifths the part would write without the
  // flip, so the seven sharps the source drew come back from the score's
  // key and the point together.
  test('brings back the signature the source drew', () => {
    const { mnx } = convertValid(score(keyed('P1', 5) + keyed('P2', -5, B_FLAT)))
    const flipAt = mnx.parts[1]?.transposition?.keyFifthsFlipAt ?? 0
    const interval = mnx.parts[1]?.transposition?.interval
    const concert = mnx.global.measures[0]?.key?.fifths ?? 0
    const written = concert - 12 * (interval?.staffDistance ?? 0) + 7 * (interval?.halfSteps ?? 0)

    expect(written >= flipAt ? written - 12 : written).toBe(-5)
  })

  // The score's key is the first stated at a measure, so a measure where
  // only the flipping part states one would take its spelling and re-spell
  // every other part. What it contributes is the key, in the score's own
  // spelling.
  test('contributes the score’s spelling where it is the only part stating one', () => {
    const restated =
      `<part id="P1"><measure number="1"><attributes><key><fifths>5</fifths></key>` +
      `</attributes>${NOTE}</measure><measure number="2">${NOTE}</measure></part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>-5</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>-5</fifths></key></attributes>` +
      `${NOTE}</measure></part>`
    const { score: result, warnings } = read(score(restated))

    expect(result.globalMeasures.map((measure) => measure.key)).toEqual([
      { fifths: 5 },
      { fifths: 5 },
    ])
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings).toEqual([])
  })

  // A measure the score states no key at has nothing to compare the part
  // against, so the flip is settled by the signature the part writes rather
  // than by how far the merge has reached: the reading another measure of
  // the part settled for the same signature is the one contributed here.
  // Otherwise the measure takes the flipped spelling and the score gains a
  // key change the source does not have.
  test('contributes the score\u2019s spelling before the score states a key', () => {
    const late =
      `<part id="P1"><measure number="1">${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>5</fifths></key></attributes>` +
      `${NOTE}</measure></part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>-5</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>-5</fifths></key></attributes>` +
      `${NOTE}</measure></part>`
    const { score: result, warnings } = read(score(late))

    expect(result.globalMeasures.map((measure) => measure.key)).toEqual([
      { fifths: 5 },
      { fifths: 5 },
    ])
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings).toEqual([])
  })

  // Four flats read back as G-flat or, through the flip, as F-sharp, and no
  // other measure settles four flats. F-sharp is nearer the five sharps the
  // score settles at the next measure, so the spelling stays on that side.
  test('spells a signature no measure settles near the key of the nearest that is', () => {
    const unsettled =
      `<part id="P1"><measure number="1">${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>5</fifths></key></attributes>` +
      `${NOTE}</measure></part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>-4</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>-5</fifths></key></attributes>` +
      `${NOTE}</measure></part>`
    const { score: result, warnings } = read(score(unsettled))

    expect(result.globalMeasures.map((measure) => measure.key)).toEqual([
      { fifths: 6 },
      { fifths: 5 },
    ])
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings).toEqual([])
  })

  describe('spelling a signature no measure settles', () => {
    /** P1 at concert pitch and P2 transposing, each a list of keys by measure. */
    const parts = (
      concert: (number | undefined)[],
      transposing: (number | undefined)[],
      transpose: string,
    ) => {
      const part = (id: string, keys: (number | undefined)[], extra: string) =>
        `<part id="${id}">` +
        keys
          .map(
            (fifths, index) =>
              `<measure number="${String(index + 1)}"><attributes>` +
              (fifths === undefined ? '' : `<key><fifths>${String(fifths)}</fifths></key>`) +
              (index === 0 ? extra : '') +
              `</attributes>${NOTE}</measure>`,
          )
          .join('') +
        '</part>'
      return read(score(part('P1', concert, '') + part('P2', transposing, transpose))).score
    }

    test('looks past a measure that settles nothing for the nearest that does', () => {
      const result = parts([undefined, undefined, 5], [-4, undefined, -5], B_FLAT)

      expect(result.globalMeasures[0]?.key).toEqual({ fifths: 6 })
    })

    // Flipping up: a D trumpet, written a major second below what it sounds,
    // writes the score's six flats as four sharps. Three sharps read back as
    // B major or as C-flat, which is nearer.
    test('spells toward the nearest settled key for a part that flips up', () => {
      const D_TRUMPET = '<transpose><diatonic>1</diatonic><chromatic>2</chromatic></transpose>'
      const result = parts([undefined, -6], [3, 4], D_TRUMPET)

      expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(-8)
      expect(result.globalMeasures[0]?.key).toEqual({ fifths: -7 })
    })

    // One sharp reads back as F major or, through the flip, eleven sharps, each
    // six fifths from the five sharps settled next.
    test('reads a signature as it stands where both readings are as near', () => {
      const result = parts([undefined, 5], [1, -5], B_FLAT)

      expect(result.globalMeasures[0]?.key).toEqual({ fifths: -1 })
    })
  })

  // With the flip at eight, five sharps write seven sharps, not the five flats
  // the part writes. Only the direct reading, C-flat, writes them back.
  test('keeps the direct reading where the other does not write the signature back', () => {
    const unsettled =
      `<part id="P1"><measure number="1">${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>6</fifths></key></attributes>` +
      `${NOTE}</measure></part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>-5</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>-4</fifths></key></attributes>` +
      `${NOTE}</measure></part>`
    const { score: result } = read(score(unsettled))

    expect(result.globalMeasures.map((measure) => measure.key)).toEqual([
      { fifths: -7 },
      { fifths: 6 },
    ])
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(8)
  })

  // Seven sharps and, at the next measure, five flats both read back as the
  // score's five sharps: the part flips at one and not the other. MNX states
  // one flip point, so the seven sharps cannot be drawn, and that is reported.
  test('reports a signature the flip point cannot write back', () => {
    const both =
      `<part id="P1"><measure number="1">${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>5</fifths></key></attributes>` +
      `${NOTE}</measure></part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>7</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>-5</fifths></key></attributes>` +
      `${NOTE}</measure></part>`
    const { score: result, warnings } = read(score(both))

    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings.map((w) => [w.code, w.context.part, w.context.measure])).toEqual([
      ['unrepresentable:cross-part-key', 'P2', 1],
    ])
  })

  // The score's key in force settles the reading before any other measure
  // does, so a part restating its signature after the score changes spelling
  // takes the new spelling.
  test('contributes the score’s spelling in force after the score changes it', () => {
    const respelled =
      `<part id="P1"><measure number="1"><attributes><key><fifths>5</fifths></key>` +
      `</attributes>${NOTE}</measure>` +
      `<measure number="2"><attributes><key><fifths>-7</fifths></key></attributes>` +
      `${NOTE}</measure><measure number="3">${NOTE}</measure></part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>-5</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure><measure number="2">${NOTE}</measure>` +
      `<measure number="3"><attributes><key><fifths>-5</fifths></key></attributes>` +
      `${NOTE}</measure></part>`
    const { score: result, warnings } = read(score(respelled))

    expect(result.globalMeasures.map((measure) => measure.key)).toEqual([
      { fifths: 5 },
      { fifths: -7 },
      { fifths: -7 },
    ])
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings).toEqual([])
    convertValid(score(respelled))
  })

  // The ordinary transposing part: it writes the signature its transposition
  // asks for, so there is nothing to flip and no point to state.
  test('states no point for a part writing the signature it is asked for', () => {
    const { score: result, warnings } = read(score(keyed('P1', 0) + keyed('P2', 2, B_FLAT)))

    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBeUndefined()
    expect(warnings).toEqual([])
  })

  // The other direction, which is the one the test suite's transposing-
  // instruments file reaches: the score's nine flats leave a B-flat
  // instrument seven flats to write, and it writes five sharps instead. A
  // point below zero adds the twelve fifths back rather than taking them off.
  test('states a point below zero for a part writing the sharper signature', () => {
    const { score: result, warnings } = read(score(keyed('P1', -9) + keyed('P2', 5, B_FLAT)))

    expect(result.globalMeasures[0]?.key).toEqual({ fifths: -9 })
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(-7)
    expect(warnings).toEqual([])
  })

  // A measure the part states no key in contributes none: the key it stands
  // in was settled where it was stated.
  test('contributes nothing for a measure the part states no key in', () => {
    const twoMeasures =
      '<part id="P1"><measure number="1"><attributes><key><fifths>5</fifths></key>' +
      `</attributes>${NOTE}</measure><measure number="2">${NOTE}</measure></part>` +
      '<part id="P2"><measure number="1"><attributes><key><fifths>-5</fifths></key>' +
      `${B_FLAT}</attributes>${NOTE}</measure><measure number="2">${NOTE}</measure></part>`
    const { score: result, warnings } = read(score(twoMeasures))

    expect(result.globalMeasures[1]?.key).toBeUndefined()
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(7)
    expect(warnings).toEqual([])
  })

  // A part in a different key with no point to state contributes the key it
  // is in, not the score's, and the disagreement is reported.
  test('contributes its own key where it differs and no point is stated', () => {
    const later =
      '<part id="P1"><measure number="1"><attributes><key><fifths>5</fifths></key>' +
      `</attributes>${NOTE}</measure><measure number="2">${NOTE}</measure></part>` +
      `<part id="P2"><measure number="1">${NOTE}</measure>` +
      '<measure number="2"><attributes><key><fifths>-9</fifths></key></attributes>' +
      `${NOTE}</measure></part>`
    const { score: result, warnings } = read(score(later))

    expect(result.globalMeasures[1]?.key).toEqual({ fifths: -9 })
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:cross-part-key'])
  })

  // One point cannot state a part that writes seven sharps and then five
  // flats for the same five sharps of concert key. The flat spelling is
  // the score's key spelled the other way, so it does not re-spell the
  // parts that stated the key first.
  test.each([
    ['at the measure start', '', '<attributes><key><fifths>-5</fifths></key></attributes>'],
    ['late in the measure before', '<attributes><key><fifths>-5</fifths></key></attributes>', ''],
  ])(
    'keeps the score’s spelling where a part with no point flips %s',
    (_name, lateInFirst, atSecond) => {
      const flipped =
        `<part id="P1"><measure number="1"><attributes><key><fifths>5</fifths></key>` +
        `</attributes>${NOTE}</measure><measure number="2">${NOTE}</measure></part>` +
        `<part id="P2"><measure number="1"><attributes><key><fifths>7</fifths></key>` +
        `${B_FLAT}</attributes>${NOTE}${lateInFirst}</measure>` +
        `<measure number="2">${atSecond}${NOTE}</measure></part>`
      const { score: result, warnings } = read(score(flipped))

      expect(result.globalMeasures.map((measure) => measure.key)).toEqual([
        { fifths: 5 },
        { fifths: 5 },
      ])
      expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBeUndefined()
      expect(warnings.map((w) => [w.code, w.context])).toEqual([
        ['unrepresentable:cross-part-key', { part: 'P2', measure: 2 }],
      ])
      convertValid(score(flipped))
    },
  )

  // A transposing part can be in a different key outright, which no point
  // accounts for: only twelve fifths is the same key spelled the other way.
  test('reports a transposing part in a different key', () => {
    const { score: result, warnings } = read(score(keyed('P1', 0) + keyed('P2', 5, B_FLAT)))

    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:cross-part-key'])
  })

  // The same point covers a part that flips only where the signature runs
  // deep into the flats and writes what it is asked for elsewhere.
  test('states one point below zero for a part that flips only in the flats', () => {
    const change = (fifths: number) =>
      `<measure number="2"><attributes><key><fifths>${String(fifths)}</fifths></key>` +
      `</attributes>${NOTE}</measure>`
    const mixed =
      `<part id="P1"><measure number="1"><attributes><key><fifths>-9</fifths></key>` +
      `</attributes>${NOTE}</measure>${change(0)}</part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>5</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>${change(2)}</part>`
    const { score: result, warnings } = read(score(mixed))

    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(-7)
    expect(warnings).toEqual([])
  })

  // A part at concert pitch has no transposition to state a flip on, so a
  // signature twelve fifths from the score's is a disagreement it cannot
  // settle.
  test('reports a part at concert pitch spelling the key the other way', () => {
    const { warnings } = read(score(keyed('P1', 5) + keyed('P2', -7)))

    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:cross-part-key'])
  })

  /** Two parts at concert pitch, each stating the keys given, measure by measure. */
  const concert = (...parts: readonly (number | undefined)[][]) =>
    parts
      .map(
        (keys, index) =>
          `<part id="P${String(index + 1)}">` +
          keys
            .map(
              (fifths, measure) =>
                `<measure number="${String(measure + 1)}">` +
                (fifths === undefined
                  ? ''
                  : `<attributes><key><fifths>${String(fifths)}</fifths></key></attributes>`) +
                `${NOTE}</measure>`,
            )
            .join('') +
          '</part>',
      )
      .join('')

  // A part at concert pitch has no point to state either. Where an earlier
  // part has the measure and the score's key is in force, the other
  // spelling is that key. Elsewhere it is the only key stated.
  const key = (measure: number) => ['unrepresentable:cross-part-key', { part: 'P2', measure }]
  test.each([
    [
      'the score’s spelling for the same key written flatter',
      [5, undefined],
      [5, -7],
      [5, 5],
      [key(2)],
    ],
    [
      'the score’s spelling for the same key written sharper',
      [-7, undefined],
      [-7, 5],
      [-7, -7],
      [key(2)],
    ],
    [
      'the score’s spelling after the score changes it',
      [5, -7, undefined],
      [5, undefined, 5],
      [5, -7, -7],
      [key(2), key(3)],
    ],
    [
      'its own spelling where the score has no key in force yet',
      [undefined, -7],
      [5, undefined],
      [5, -7],
      [key(2)],
    ],
  ])('contributes %s', (_name, first, second, expected, reported) => {
    const source = score(concert(first, second))
    const { score: result, warnings } = read(source)

    expect(result.globalMeasures.map((measure) => measure.key?.fifths)).toEqual(expected)
    expect(warnings.map((w) => [w.code, w.context])).toEqual(reported)
    convertValid(source)
  })

  // One point covers the whole part and its sign picks the direction, so a
  // part taking twelve fifths off at one key change and adding twelve at
  // the next cannot be stated. The score's nine flats leave a B-flat
  // instrument seven flats to write, which it spells as five sharps.
  test('reports a part flipping both ways', () => {
    const change = (fifths: number) =>
      `<measure number="2"><attributes><key><fifths>${String(fifths)}</fifths></key>` +
      `</attributes>${NOTE}</measure>`
    const both =
      `<part id="P1"><measure number="1"><attributes><key><fifths>5</fifths></key>` +
      `</attributes>${NOTE}</measure>${change(-9)}</part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>-5</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>${change(5)}</part>`
    const { score: result, warnings } = read(score(both))

    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual([
      'unrepresentable:cross-part-key',
      'unrepresentable:cross-part-key',
    ])
  })

  // The point stands between the keys the part flips and the keys it writes
  // as its transposition asks, so a part that flips at a smaller signature
  // than one it leaves alone cannot be stated either.
  test('reports a part flipping at a smaller signature than one it leaves alone', () => {
    const change = (fifths: number) =>
      `<measure number="2"><attributes><key><fifths>${String(fifths)}</fifths></key>` +
      `</attributes>${NOTE}</measure>`
    const mixed =
      `<part id="P1"><measure number="1"><attributes><key><fifths>5</fifths></key>` +
      `</attributes>${NOTE}</measure>${change(6)}</part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>-5</fifths></key>` +
      `${B_FLAT}</attributes>${NOTE}</measure>${change(8)}</part>`
    const { score: result, warnings } = read(score(mixed))

    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:cross-part-key'])
  })

  // A part that flips at a large signature and writes a small one as its
  // transposition asks is covered by one point, which stands between them.
  test('states one point for a part that flips only where the signature is large', () => {
    const change = (fifths: number, transpose = '') =>
      `<measure number="2"><attributes><key><fifths>${String(fifths)}</fifths></key>` +
      `${transpose}</attributes>${NOTE}</measure>`
    const mixed =
      `<part id="P1"><measure number="1"><attributes><key><fifths>0</fifths></key>` +
      `</attributes>${NOTE}</measure>${change(5)}</part>` +
      `<part id="P2"><measure number="1"><attributes><key><fifths>3</fifths></key>` +
      `${E_FLAT}</attributes>${NOTE}</measure>${change(-4)}</part>`
    const { score: result, warnings } = read(score(mixed))

    // An E-flat instrument writes three fifths above what it sounds: the
    // score's C major is its three sharps, and the score's five sharps
    // would be eight, written as four flats instead.
    expect(result.parts[1]?.transposition?.keyFifthsFlipAt).toBe(8)
    expect(warnings).toEqual([])
  })
})

// The reader works out the time signature each measure opens with before it
// reads the part, walking each measure with a cursor of its own. It has to
// place a time signature where the measure builder does: at the measure
// start, or partway through, where it takes effect at the next measure.
describe('the time signature worked out ahead of a part', () => {
  const pitch = '<pitch><step>C</step><octave>4</octave></pitch>'
  const quarter = `<note>${pitch}<duration>4</duration><type>quarter</type></note>`
  const threeFour = '<attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>'

  const triplet = ['start', '', 'stop']
    .map(
      (bracket) =>
        `<note>${pitch}<type>eighth</type><time-modification><actual-notes>3</actual-notes>` +
        '<normal-notes>2</normal-notes></time-modification>' +
        (bracket ? `<notations><tuplet type="${bracket}"/></notations>` : '') +
        '</note>',
    )
    .join('')
  const tremoloPair = (ornament: (type: string) => string) =>
    ['start', 'stop']
      .map(
        (type) =>
          `<note>${pitch}<type>quarter</type><notations>${ornament(type)}</notations></note>`,
      )
      .join('')
  // A note of a two-note tremolo lasts half its written value, whether or not
  // it states the pair's ratio, and a single-note tremolo scales nothing. A
  // note can carry more than one <notations> and <ornaments>. Each entry
  // gives the divisions the pair of quarters lasts.
  const tremolos: [string, (type: string) => string, number][] = [
    [
      'a two-note tremolo',
      (type) => `<ornaments><tremolo type="${type}">2</tremolo></ornaments>`,
      4,
    ],
    [
      'a two-note tremolo in a second <notations>',
      (type) =>
        `<fermata/></notations><notations><ornaments><tremolo type="${type}">2</tremolo></ornaments>`,
      4,
    ],
    [
      'a two-note tremolo in a second <ornaments>',
      (type) =>
        `<ornaments><trill-mark/></ornaments><ornaments><tremolo type="${type}">2</tremolo></ornaments>`,
      4,
    ],
    [
      'a two-note tremolo after a single-note one',
      (type) =>
        `<ornaments><tremolo type="single">3</tremolo><tremolo type="${type}">2</tremolo></ornaments>`,
      4,
    ],
    ['a single-note tremolo', () => '<ornaments><tremolo type="single">3</tremolo></ornaments>', 8],
  ]

  const backup = (units: number) => `<backup><duration>${String(units)}</duration></backup>`

  function opened(before: string, after: string): { readAhead: string[]; output: string[] } {
    const measures = [
      '<attributes><divisions>4</divisions><time><beats>2</beats><beat-type>4</beat-type>' +
        `</time></attributes>${quarter}${quarter}`,
      before + threeFour + after,
      quarter,
    ]
    const source =
      '<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part>' +
      '</part-list><part id="P1">' +
      measures
        .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
        .join('') +
      '</part></score-partwise>'
    const named = (time: { count: number; unit: number } | undefined) =>
      time ? `${String(time.count)}/${String(time.unit)}` : 'none'
    let inForce: { count: number; unit: number } | undefined
    const output = convertValid(source).mnx.global.measures.map((measure) =>
      named((inForce = measure.time ?? inForce)),
    )
    const part = parseXmlRoot(source).children.find((found) => found.name === 'part')
    return { readAhead: timesInForce([part!])[0]!.map(({ inForce }) => named(inForce)), output }
  }

  test.each([
    ['nothing', '', '3/4'],
    ['a <backup> to the measure start', `${quarter}<backup><duration>4</duration></backup>`, '3/4'],
    ['a <forward>', '<forward><duration>4</duration></forward>', '2/4'],
    ['a grace note', `<note><grace/>${pitch}<type>eighth</type></note>`, '3/4'],
    [
      'a <backup> past the start that a <forward> does not undo',
      `${quarter}<backup><duration>8</duration></backup><forward><duration>2</duration></forward>`,
      '3/4',
    ],
    [
      'a note after a <backup> past the start',
      `${quarter}<backup><duration>8</duration></backup>${quarter}`,
      '2/4',
    ],
    [
      'a chord note and a <backup> to the measure start',
      `${quarter}<note><chord/>${pitch}<duration>4</duration><type>quarter</type></note>` +
        '<backup><duration>4</duration></backup>',
      '3/4',
    ],
    [
      'a note with no <duration>, scaled by its ratio',
      `<note>${pitch}<type>eighth</type><time-modification><actual-notes>3</actual-notes>` +
        '<normal-notes>2</normal-notes></time-modification></note>',
      '2/4',
    ],
    [
      'a rest marked as the measure with no <duration>',
      '<note><rest measure="yes"/></note>',
      '2/4',
    ],
    // A <backup> of the divisions a note lasts returns to the measure start,
    // and one a division shorter leaves the cursor past it, so a note read as
    // lasting longer or shorter places the time signature elsewhere.
    ...(
      [
        ['a tuplet with no <duration>', triplet, 4],
        ['a rest with no <duration>', '<note><rest/><type>quarter</type></note>', 4],
        ...tremolos.map(
          ([name, ornament, lasts]) =>
            [`${name} stating no ratio and no <duration>`, tremoloPair(ornament), lasts] as const,
        ),
      ] as const
    ).flatMap(([name, notes, lasts]) => [
      [
        `${name}, and a <backup> of the ${String(lasts)} divisions it lasts`,
        notes + backup(lasts),
        '3/4',
      ],
      [`${name}, and a <backup> one division shorter`, notes + backup(lasts - 1), '2/4'],
    ]),
  ])('places a time signature after %s where the measure does', (_name, before, second) => {
    // A rest filling the measure leaves no room in its voice for a note.
    const { readAhead, output } = opened(before, before.includes('measure="yes"') ? '' : quarter)

    expect(readAhead[1]).toBe(second)
    expect(readAhead).toEqual(output)
  })

  // The part reader measures a two-note tremolo's stop note in a tuplet by the
  // tuplet and the tremolo around it, and does not read its ratio's counts.
  test('measures a tremolo stop note in a tuplet whatever counts its ratio states', () => {
    const tremoloNote = (type: string, normal: string) =>
      `<note>${pitch}<type>eighth</type><time-modification><actual-notes>6</actual-notes>` +
      `<normal-notes>${normal}</normal-notes></time-modification>` +
      `<notations><ornaments><tremolo type="${type}">2</tremolo></ornaments></notations></note>`
    const tripletEighth =
      `<note>${pitch}<type>eighth</type><time-modification><actual-notes>3</actual-notes>` +
      '<normal-notes>2</normal-notes></time-modification></note>'
    const half = `<note>${pitch}<duration>8</duration><type>half</type></note>`
    const { readAhead, output } = opened(
      tremoloNote('start', '2') +
        tremoloNote('stop', '2.0') +
        tripletEighth +
        tripletEighth +
        half +
        backup(12),
      quarter,
    )

    expect(readAhead[1]).toBe('3/4')
    expect(readAhead).toEqual(output)
  })

  // The score takes its time signature at each measure from the first part
  // stating one there, so the read-ahead says which measures a part states
  // one for, as the reader settles it.
  const time = (beats: number, attributes = '') =>
    `<attributes><time${attributes}><beats>${String(beats)}</beats>` +
    '<beat-type>4</beat-type></time></attributes>'
  const DIVISIONS = '<attributes><divisions>4</divisions></attributes>'
  const senzaMisura = '<attributes><time><senza-misura/></time></attributes>'

  test.each([
    ['a change after the notes', [time(2) + quarter + time(3), quarter], ['2/4', '3/4', 'none']],
    [
      'the time signature in force restated after the notes',
      [time(2) + quarter + time(2), quarter],
      ['2/4', 'none', 'none'],
    ],
    [
      'the time signature in force restated at the start',
      [time(2) + quarter, time(2) + quarter],
      ['2/4', '2/4', 'none'],
    ],
    [
      'the same meter drawn another way after the notes',
      [time(2) + quarter + time(2, ' symbol="cut"'), quarter],
      ['2/4', '2/4', 'none'],
    ],
    [
      'a change after the notes, and another at the next start',
      [time(2) + quarter + time(3), time(4) + quarter],
      ['2/4', '4/4', 'none'],
    ],
    [
      'senza misura after the notes',
      [time(2) + quarter + senzaMisura, quarter],
      ['2/4', 'none', 'none'],
    ],
    [
      'senza misura at the start, then a rest marked as the measure and a change after it',
      [time(3) + quarter, senzaMisura + '<note><rest measure="yes"/></note>' + time(2)],
      ['3/4', 'none', '2/4'],
    ],
    [
      'senza misura at the start, and the time signature before it restated after the notes',
      [time(2) + quarter, senzaMisura + quarter + time(2)],
      ['2/4', 'none', 'none'],
    ],
  ])('says which measures a part states a time signature for, with %s', (_, written, stated) => {
    const source =
      '<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part>' +
      '</part-list><part id="P1">' +
      [
        '<attributes><divisions>4</divisions></attributes>' + (written[0] ?? ''),
        ...written.slice(1),
        quarter,
      ]
        .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
        .join('') +
      '</part></score-partwise>'
    const named = (found: { count: number; unit: number } | undefined) =>
      found ? `${String(found.count)}/${String(found.unit)}` : 'none'
    const part = parseXmlRoot(source).children.find((found) => found.name === 'part')
    const readAhead = timesInForce([part!])[0]!.map((times) => named(times.stated))

    expect(readAhead).toEqual(stated)
    expect(readAhead).toEqual(
      read(source).score.globalMeasures.map((measure) => named(measure.time)),
    )
  })

  // The statement at the start stands for this measure, and the one after the
  // notes opens the next, whatever order the source writes them in.
  test('opens the next measure with a statement after the notes that comes before one at the start', () => {
    const source =
      '<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part>' +
      '</part-list><part id="P1">' +
      [
        '<attributes><divisions>4</divisions></attributes>' +
          quarter +
          time(3) +
          '<backup><duration>4</duration></backup>' +
          time(4),
        quarter,
      ]
        .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
        .join('') +
      '</part></score-partwise>'
    const named = (found: { count: number; unit: number } | undefined) =>
      found ? `${String(found.count)}/${String(found.unit)}` : 'none'
    const part = parseXmlRoot(source).children.find((found) => found.name === 'part')

    expect(timesInForce([part!])[0]!.map(({ inForce }) => named(inForce))).toEqual(['4/4', '3/4'])
    expect(read(source).score.globalMeasures.map((measure) => named(measure.time))).toEqual([
      '4/4',
      '3/4',
    ])
  })

  // A part that states no time signature runs to the barline the other parts
  // state, so a measure rest with no <duration> lasts as long as that, and a
  // statement after it opens the next measure.
  describe('a time signature after a measure rest that states no <duration>', () => {
    const REST = '<note><rest measure="yes"/></note>'
    const lasting = (units: number) =>
      `<note><rest measure="yes"/><duration>${String(units)}</duration></note>`
    const named = (found: { count: number; unit: number } | undefined) =>
      found ? `${String(found.count)}/${String(found.unit)}` : 'none'

    test.each([
      [
        'of a later part',
        [
          [time(4) + REST, REST, REST],
          [REST + time(3), REST, REST],
        ],
        '4/4 3/4 none',
      ],
      [
        'of an earlier part',
        [
          [REST + time(3), REST, REST],
          [time(4) + REST, REST, REST],
        ],
        '4/4 3/4 none',
      ],
      [
        'after the score has changed its time signature',
        [
          [time(2) + REST, time(4) + REST, REST],
          [REST, REST + backup(8) + time(3), REST],
        ],
        '2/4 4/4 3/4',
      ],
      [
        'after a measure in the time signature before',
        [
          [time(2) + REST, REST, REST],
          [REST, REST + time(3), REST],
        ],
        '2/4 none 3/4',
      ],
      [
        'of two parts that state none before',
        [
          [REST + time(3), REST, REST],
          [REST + time(3), REST, REST],
          [time(4) + REST, REST, REST],
        ],
        '4/4 3/4 none',
      ],
      [
        'where another part states one after a <backup> over a rest that states its own',
        [
          [lasting(16) + backup(16) + time(4), REST, REST],
          [REST + time(3), REST, REST],
        ],
        '4/4 3/4 none',
      ],
      [
        'of an unmetered part, in a score that has changed since',
        [
          [time(2) + REST, time(4) + REST, REST],
          [time(2) + REST, senzaMisura + REST + backup(8) + time(3), REST],
        ],
        '2/4 4/4 3/4',
      ],
      [
        'where a part that states its own changes it in the same measure',
        [
          [REST, REST + backup(8) + time(2), REST],
          [time(2) + REST, time(4) + REST + time(3), REST],
        ],
        '2/4 4/4 2/4',
      ],
    ])('stands where the measure builder places it, %s', (_, written, stated) => {
      const source = score(
        written
          .map(
            (measures, part) =>
              `<part id="P${String(part + 1)}">` +
              measures
                .map((body, index) => {
                  const divisions = index === 0 ? DIVISIONS : ''
                  return `<measure number="${String(index + 1)}">${divisions}${body}</measure>`
                })
                .join('') +
              '</part>',
          )
          .join(''),
      )
      const parts = timesInForce(parseXmlRoot(source).children)
      const converted = readValid(source).globalMeasures.map((measure) => measure.time)

      const readAhead = parts[0]!.map((_time, index) =>
        parts.map((times) => times[index]?.stated).find((found) => found !== undefined),
      )
      expect(readAhead.map(named).join(' ')).toBe(stated)
      expect(converted.map(named).join(' ')).toBe(stated)
    })

    test('leaves what stands before it where the score’s time signature puts it', () => {
      const dynamic =
        '<direction><direction-type><dynamics><p/></dynamics></direction-type></direction>'
      const { mnx } = convertValid(
        score(
          `<part id="P1"><measure number="1">${DIVISIONS}${time(4)}${REST}</measure></part>` +
            `<part id="P2"><measure number="1">${DIVISIONS}${REST}${backup(4)}${dynamic}` +
            `<forward><duration>4</duration></forward>${time(3)}</measure></part>`,
        ),
      )

      expect(mnx.parts[1]?.measures[0]?.dynamics).toMatchObject([
        { position: { fraction: [3, 4] } },
      ])
    })
  })

  // The rest lasts nothing until the time signature after it says how long the
  // measure is. The time signature is the measure's, and the rest fills it.
  describe('the first time signature of the score, after a measure rest that states no <duration>', () => {
    const REST = '<note><rest measure="yes"/></note>'
    const named = (found: { count: number; unit: number } | undefined) =>
      found ? `${String(found.count)}/${String(found.unit)}` : 'none'
    const parts = (...written: string[][]) =>
      score(
        written
          .map(
            (measures, part) =>
              `<part id="P${String(part + 1)}">` +
              measures
                .map((body, index) => {
                  const divisions = index === 0 ? DIVISIONS : ''
                  return `<measure number="${String(index + 1)}">${divisions}${body}</measure>`
                })
                .join('') +
              '</part>',
          )
          .join(''),
      )
    const voice = (units: number) =>
      '<note><pitch><step>C</step><octave>4</octave></pitch>' +
      `<duration>${String(units)}</duration><voice>2</voice></note>`
    const forward = (units: number) => `<forward><duration>${String(units)}</duration></forward>`

    test.each([
      ['alone', [[REST + time(3), REST]], '3/4 none', []],
      ['in a later measure', [[REST, REST + time(3), REST]], 'none 3/4 none', []],
      [
        'before another part that states none',
        [
          [REST + time(3), REST],
          [REST, REST],
        ],
        '3/4 none',
        [],
      ],
      [
        'after another part that states none',
        [
          [REST, REST],
          [REST + time(3), REST],
        ],
        '3/4 none',
        [],
      ],
      [
        'where two parts state different ones',
        [
          [REST + time(3), REST],
          [REST + time(4), REST],
        ],
        '3/4 none',
        ['unrepresentable:cross-part-time'],
      ],
      [
        'with a change after the notes of another voice',
        [[REST + time(3) + backup(12) + voice(12) + time(2), REST]],
        '3/4 2/4',
        ['missing:voice'],
      ],
      [
        'with a change after the silence of another voice',
        [[REST + time(3) + backup(12) + forward(12) + time(2), REST]],
        '3/4 2/4',
        [],
      ],
      [
        'stated a second time beside it',
        [[REST + time(3) + time(2), REST]],
        '3/4 none',
        ['inconsistent:time'],
      ],
      [
        'after a senza misura statement beside it',
        [[REST + senzaMisura + time(2), REST]],
        'none none',
        ['inconsistent:time', 'unrepresentable:senza-misura'],
      ],
    ])('applies from the start of the measure, %s', (_, written, stated, codes) => {
      const source = parts(...written)
      const ahead = timesInForce(parseXmlRoot(source).children)
      const { score: result, warnings } = read(source)

      const readAhead = ahead[0]!.map((_time, index) =>
        ahead.map((times) => times[index]?.stated).find((found) => found !== undefined),
      )
      expect(readAhead.map(named).join(' ')).toBe(stated)
      expect(result.globalMeasures.map((measure) => named(measure.time)).join(' ')).toBe(stated)
      expect(warnings.map((w) => w.code).sort()).toEqual([...codes].sort())
      expect(result.parts[0]?.measures[0]?.sequences[0]?.fullMeasure).toBeDefined()
    })

    // An <attributes> stands at one point, so all it states does.
    test('takes the key and the clef beside it to the start of the measure', () => {
      const block =
        '<attributes><key><fifths>1</fifths></key><time><beats>3</beats><beat-type>4</beat-type>' +
        '</time><clef><sign>F</sign><line>4</line></clef>' +
        '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>'
      const { mnx, warnings } = convertValid(parts([REST + block, REST]))

      expect(mnx.global.measures).toEqual([
        // One sharp written for an instrument in B flat sounds as one flat.
        { key: { fifths: -1 }, time: { count: 3, unit: 4 } },
        {},
      ])
      expect(mnx.parts[0]?.measures[0]?.clefs).toEqual([{ clef: { sign: 'F', staffPosition: 2 } }])
      expect(warnings).toEqual([])
    })

    test('takes the key and the clef written before it to the start of the measure', () => {
      const clef = '<attributes><clef><sign>F</sign><line>4</line></clef></attributes>'
      const key = '<attributes><key><fifths>2</fifths></key></attributes>'
      const { mnx, warnings } = convertValid(parts([REST + clef + key + time(3), REST]))

      expect(mnx.global.measures).toEqual([{ key: { fifths: 2 }, time: { count: 3, unit: 4 } }, {}])
      expect(mnx.parts[0]?.measures[0]?.clefs).toEqual([{ clef: { sign: 'F', staffPosition: 2 } }])
      expect(warnings).toEqual([])
    })

    test('opens the next measure where another key stands at the start of this one', () => {
      const key = (fifths: number) =>
        `<attributes><key><fifths>${String(fifths)}</fifths></key></attributes>`
      const { mnx, warnings } = convertValid(parts([key(0) + REST + key(3) + time(4), REST, REST]))

      expect(mnx.global.measures).toEqual([
        { key: { fifths: 0 } },
        { key: { fifths: 3 }, time: { count: 4, unit: 4 } },
        {},
      ])
      expect(warnings).toEqual([])
    })

    test.each([
      [
        'another part',
        [
          [voice(16), voice(12)],
          [REST + time(3), REST],
        ],
      ],
      ['its own', [[REST + time(3) + voice(4), voice(12)]]],
    ])('opens the next measure where the notes of %s run past it', (_, written) => {
      const { mnx } = convertValid(parts(...written))

      expect(mnx.global.measures.map((measure) => measure.time)).toEqual([
        undefined,
        { count: 3, unit: 4 },
      ])
    })

    test('leaves a clef written after it at the end of the measure', () => {
      const clef = '<attributes><clef><sign>F</sign><line>4</line></clef></attributes>'
      const { mnx } = convertValid(parts([REST + time(3) + clef, REST]))

      expect(mnx.parts[0]?.measures[0]?.clefs).toEqual([
        { clef: { sign: 'F', staffPosition: 2 }, position: { fraction: [3, 4] } },
      ])
    })

    test('gives what stands beside it no place among grace notes after the rest', () => {
      const grace =
        '<note><grace/><pitch><step>D</step><octave>4</octave></pitch><type>eighth</type></note>'
      const block = time(3).replace(
        '</attributes>',
        '<clef><sign>F</sign><line>4</line></clef><staff-details><staff-lines>4</staff-lines>' +
          '</staff-details></attributes>',
      )
      const { mnx } = convertValid(parts([REST + grace + block + grace, REST]))
      const measure = mnx.parts[0]?.measures[0]

      expect(measure?.clefs).toEqual([{ clef: { sign: 'F', staffPosition: 3 } }])
      expect(measure?.staffConfigs).toEqual([{ config: { lines: 4 } }])
    })

    test('takes the transposition beside it to the start, for another voice', () => {
      const block = time(3).replace(
        '</attributes>',
        '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>',
      )
      const { parts: read } = readValid(parts([REST + block + backup(12) + voice(12), REST]))

      // A written C sounds as B flat.
      expect(read[0]?.measures[0]?.sequences[1]?.content).toMatchObject([
        { body: { notes: [{ pitch: { step: 'B', octave: 3, alter: -1 } }] } },
      ])
    })

    describe('and an <attributes> after the time signature', () => {
      const block = (content: string) => `<attributes>${content}</attributes>`
      const key = (fifths: number, staff = '') =>
        `<key${staff && ` number="${staff}"`}><fifths>${String(fifths)}</fifths></key>`
      const transpose = (diatonic: number, chromatic: number) =>
        `<transpose><diatonic>${String(diatonic)}</diatonic>` +
        `<chromatic>${String(chromatic)}</chromatic></transpose>`
      const inBFlat = transpose(-1, -2)
      const bassClef = '<clef><sign>F</sign><line>4</line></clef>'
      const trebleClef = '<clef><sign>G</sign><line>2</line></clef>'
      const TWO_STAVES = block('<staves>2</staves>')
      const WHOLE_REST = '<note><rest measure="yes"/><type>whole</type></note>'
      const grace =
        '<note><grace/><pitch><step>D</step><octave>4</octave></pitch><type>eighth</type></note>'
      const forte =
        '<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>'
      const doubleBar = '<barline location="right"><bar-style>light-light</bar-style></barline>'
      const converted = (...written: string[][]) => {
        const { mnx, warnings } = convertValid(parts(...written))
        return {
          keys: mnx.global.measures.map((measure) => measure.key?.fifths),
          times: mnx.global.measures.map((measure) => named(measure.time)).join(' '),
          codes: warnings.map((w) => w.code).filter((code) => code !== 'missing:voice'),
        }
      }

      test.each([
        ['directly', [[REST + time(3) + block(key(2)), REST]]],
        ['after a whole rest', [[WHOLE_REST + time(3) + block(key(2)), REST]]],
        ['after a clef', [[REST + time(3) + block(bassClef) + block(key(2)), REST]]],
        ['after a direction', [[REST + time(3) + forte + block(key(2)), REST]]],
        ['before another voice', [[REST + time(3) + block(key(2)) + backup(12) + voice(12), REST]]],
        [
          'for each staff, in one <attributes>',
          [[TWO_STAVES + REST + time(3) + block(key(2, '1') + key(2, '2')), REST]],
        ],
        [
          'for each staff, in two <attributes>',
          [[TWO_STAVES + REST + time(3) + block(key(2, '1')) + block(key(2, '2')), REST]],
        ],
        [
          'for the second staff, after the time signature and the key of the first',
          [
            [
              TWO_STAVES +
                REST +
                time(3).replace('</time>', `</time>${key(2, '1')}`) +
                block(key(2, '2')),
              REST,
            ],
          ],
        ],
        [
          'for the second staff, where the key of the first is before the rest',
          [[TWO_STAVES + block(key(2, '1')) + REST + time(3) + block(key(2, '2')), REST]],
        ],
        [
          'in each of two parts',
          [
            [REST + time(3) + block(key(2)), REST],
            [REST + time(3) + block(key(2)), REST],
          ],
        ],
        [
          'before a part that states neither',
          [
            [REST + time(3) + block(key(2)), REST],
            [REST, REST],
          ],
        ],
      ])('takes its key to the start of the measure, stated %s', (_, written) => {
        expect(converted(...written)).toEqual({
          keys: [2, undefined],
          times: '3/4 none',
          codes: [],
        })
      })

      test('takes its key to the start of a measure after one in another key', () => {
        expect(converted([block(key(1)) + REST, REST + time(3) + block(key(2)), REST])).toEqual({
          keys: [1, 2, undefined],
          times: 'none 3/4 none',
          codes: [],
        })
      })

      test('takes the clef beside its key to the start of the measure', () => {
        const { mnx } = convertValid(parts([REST + time(3) + block(key(2) + bassClef), REST]))

        expect(mnx.parts[0]?.measures[0]?.clefs).toEqual([
          { clef: { sign: 'F', staffPosition: 2 } },
        ])
      })

      // Two sharps written for an instrument in B flat sound as no sharps.
      test.each([
        ['in the <attributes> of the key', time(3) + block(key(2) + inBFlat)],
        ['after the key', time(3) + block(key(2)) + block(inBFlat)],
        ['before the key', time(3) + block(inBFlat) + block(key(2))],
        [
          'after the time signature and the key',
          time(3).replace('</time>', `</time>${key(2)}`) + block(inBFlat),
        ],
      ])('takes its transposition to the start of the measure, stated %s', (_, after) => {
        expect(converted([REST + after, voice(12)])).toEqual({
          keys: [0, undefined],
          times: '3/4 none',
          codes: [],
        })
      })

      test('takes its transposition to the start of the measure, for another voice', () => {
        const source = parts([REST + time(3) + block(inBFlat) + backup(12) + voice(12), REST])
        const { parts: read } = readValid(source)

        expect(read).toHaveLength(1)
        // A written C sounds as B flat.
        expect(read[0]?.measures[0]?.sequences[1]?.content).toMatchObject([
          { body: { notes: [{ pitch: { step: 'B', octave: 3, alter: -1 } }] } },
        ])
      })

      test.each([
        ['a key before the rest', block(key(1)) + REST + time(3) + block(key(2)), 1],
        [
          'the key of each staff before the rest',
          TWO_STAVES + block(key(1, '1') + key(1, '2')) + REST + time(3) + block(key(2)),
          1,
        ],
        [
          'a key for every staff before the rest',
          TWO_STAVES + block(key(1)) + REST + time(3) + block(key(2, '1') + key(2, '2')),
          1,
        ],
        [
          'the numbered keys of the same staves',
          TWO_STAVES +
            block(key(1, '1') + key(1, '2')) +
            REST +
            time(3) +
            block(key(2, '1') + key(2, '2')),
          1,
        ],
        [
          'a key beside the time signature',
          REST + time(3).replace('</time>', `</time>${key(1)}`) + block(key(2)),
          1,
        ],
        ['a key after the time signature', REST + time(3) + block(key(1)) + block(key(2)), 1],
        ['the notes of another voice', REST + time(3) + backup(12) + voice(12) + block(key(2))],
        ['the silence of another voice', REST + time(3) + backup(12) + forward(12) + block(key(2))],
        ['the right barline', REST + time(3) + doubleBar + block(key(2))],
        ['a change of clef', block(trebleClef) + REST + time(3) + block(bassClef) + block(key(2))],
        [
          'a change of transposition',
          block(inBFlat) + REST + time(3) + block(transpose(0, 0)) + block(key(2)),
        ],
      ])('leaves its key to the next measure after %s', (_, first, opening?: number) => {
        expect(converted([first, REST])).toEqual({
          keys: [opening, 2],
          times: '3/4 none',
          codes: [],
        })
      })

      test('leaves its key to the next measure after a grace note', () => {
        expect(converted([REST + time(3) + grace + block(key(2)), REST])).toEqual({
          keys: [undefined, 2],
          times: '3/4 none',
          codes: ['unrepresentable:grace-beside-rest'],
        })
      })

      test('leaves its clef after a grace note where a <backup> takes both to the start', () => {
        const after = backup(12) + grace + time(3) + block(key(2) + bassClef) + voice(12)
        const { mnx } = convertValid(parts([REST + after, REST]))

        expect(mnx.global.measures[0]).toEqual({
          key: { fifths: 2 },
          time: { count: 3, unit: 4 },
        })
        expect(mnx.parts[0]?.measures[0]?.clefs).toEqual([
          { clef: { sign: 'F', staffPosition: 2 }, position: { fraction: [0, 1], graceIndex: 0 } },
        ])
      })

      test('opens the next measure with both where the notes of another part run past', () => {
        expect(converted([voice(16), voice(12)], [REST + time(3) + block(key(2)), REST])).toEqual({
          keys: [undefined, 2],
          times: 'none 3/4',
          codes: [],
        })
      })
    })

    // A bar of silence is drawn as a whole rest in any meter, so the value of
    // the rest says no more about its length than a rest with no value does. The
    // source can count a <backup> by that value or by the length of the measure.
    describe.each([
      ['a rest with no value', REST, {}],
      [
        'a whole rest',
        '<note><rest measure="yes"/><type>whole</type></note>',
        { visualDuration: { base: 'whole' } },
      ],
    ])('after %s', (_name, rest, fullMeasure) => {
      const key =
        '<attributes><key><fifths>2</fifths></key><time><beats>3</beats>' +
        '<beat-type>4</beat-type></time></attributes>'
      const opening = (source: string) => {
        const { mnx, warnings } = convertValid(source)
        return {
          times: mnx.global.measures.map((measure) => named(measure.time)).join(' '),
          key: mnx.global.measures[0]?.key,
          first: mnx.parts[0]?.measures[0]?.sequences,
          codes: warnings.map((w) => w.code).filter((code) => code !== 'missing:voice'),
        }
      }
      const sounding = (units: number) =>
        expect.objectContaining({
          content: [expect.objectContaining({ notes: expect.any(Array) as unknown })],
          voice: String(units),
        }) as unknown

      test.each([
        ['directly', time(3), '3/4'],
        ['after a <backup> of the measure', backup(12) + time(3), '3/4'],
        ['after a <backup> of a whole', backup(16) + time(3), '3/4'],
        ['after two <backup>s of a whole', backup(12) + backup(4) + time(3), '3/4'],
        ['in a longer measure, after a <backup> of a whole', backup(16) + time(6), '6/4'],
        ['in a longer measure, after a <backup> of the measure', backup(24) + time(6), '6/4'],
      ])('opens its measure %s', (_, after, stated) => {
        expect(opening(parts([rest + after, rest]))).toEqual({
          times: `${stated} none`,
          key: undefined,
          first: [{ content: [], fullMeasure }],
          codes: [],
        })
      })

      test.each([
        ['after a <backup> of the measure', backup(12) + time(3) + voice(12)],
        ['after a <backup> of a whole', backup(16) + time(3) + voice(12)],
        ['before a <backup> of the measure', time(3) + backup(12) + voice(12)],
        ['before a <backup> of a whole', time(3) + backup(16) + voice(12)],
      ])('leaves another voice at the start of the measure, stated %s', (_, after) => {
        expect(opening(parts([rest + after, rest]))).toEqual({
          times: '3/4 none',
          key: undefined,
          first: [{ content: [], fullMeasure }, sounding(2)],
          codes: [],
        })
      })

      test('takes the key beside it to the start of the measure', () => {
        expect(opening(parts([rest + key, rest]))).toMatchObject({
          times: '3/4 none',
          key: { fifths: 2 },
          codes: [],
        })
      })

      test('opens its measure where another voice is written before the rest', () => {
        expect(opening(parts([voice(12) + backup(12) + rest + time(3), rest]))).toMatchObject({
          times: '3/4 none',
          codes: [],
        })
      })

      test('opens its measure where a rest of another voice is written between them', () => {
        const second = rest
          .replace('/><', '/><voice>2</voice><')
          .replace('/></note>', '/><voice>2</voice></note>')
        const source = parts([rest + backup(16) + second + time(3), rest])

        expect(opening(source)).toMatchObject({ times: '3/4 none', codes: [] })
      })

      // The clef stands at the end of the measure, where the next one is drawn from.
      test('leaves a clef before the <backup> where it stands', () => {
        const clef = '<attributes><clef><sign>F</sign><line>4</line></clef></attributes>'
        const { mnx } = convertValid(parts([rest + clef + backup(12) + time(3), rest]))

        expect(mnx.parts[0]?.measures[0]?.clefs).toEqual([
          { clef: { sign: 'F', staffPosition: 2 }, position: { fraction: [3, 4] } },
        ])
      })

      // The part states no time signature, so the source counts by the value.
      test('counts a <backup> of a whole in a part that takes the time signature of another', () => {
        const { mnx, warnings } = convertValid(
          parts([time(3) + voice(12)], [rest + backup(16) + voice(4) + voice(8)]),
        )

        expect(mnx.parts[1]?.measures[0]?.sequences[1]?.content).toHaveLength(2)
        expect(warnings.map((w) => w.code)).toEqual(['missing:voice'])
      })

      test('opens the next measure where it stands past the start', () => {
        expect(opening(parts([rest + backup(4) + time(3), rest]))).toMatchObject({
          times: 'none 3/4',
          codes: ['unrepresentable:mid-measure-time'],
        })
        expect(
          opening(parts([rest + backup(16) + forward(4) + time(3) + voice(8), rest])),
        ).toMatchObject({ times: 'none 3/4', codes: ['unrepresentable:mid-measure-time'] })
      })

      test('opens the next measure where another key stands at the start', () => {
        const other = '<attributes><key><fifths>0</fifths></key></attributes>'

        expect(opening(parts([other + rest + key, rest]))).toMatchObject({
          times: 'none 3/4',
          key: { fifths: 0 },
          codes: [],
        })
      })

      test('opens the next measure where the notes of another part run past it', () => {
        expect(opening(parts([voice(16), voice(12)], [rest + time(3), rest]))).toMatchObject({
          times: 'none 3/4',
        })
      })

      test('counts two <backup>s together', () => {
        expect(
          opening(parts([rest + time(3) + backup(12) + backup(4) + voice(12), rest])).codes,
        ).toEqual([])
      })

      // The first <backup> counts by the whole, so the second has no other count.
      test('counts a <backup> by the whole rest once', () => {
        const again = backup(16) + forward(4) + backup(8)

        expect(opening(parts([rest + time(3) + again + voice(12), rest])).codes).toEqual([
          'inconsistent:backup',
        ])
      })

      test('reports a <backup> that reaches past the start by either count', () => {
        expect(opening(parts([rest + backup(20) + time(3) + voice(12), rest])).codes).toEqual([
          'inconsistent:backup',
        ])
      })

      test('counts a <backup> by the time signature where that is in force', () => {
        expect(opening(parts([time(3) + rest + backup(16) + voice(12), rest])).codes).toEqual([
          'inconsistent:backup',
        ])
      })
    })

    // The time signature stands inside the measure whatever length it gives the
    // rest, so another part can hold more.
    test('leaves the measure without one where it stands inside the measure', () => {
      const bare = '<note><rest/><duration>16</duration></note>'
      const { mnx } = convertValid(parts([REST + backup(4) + time(3), REST], [bare, voice(12)]))

      expect(mnx.global.measures.map((measure) => named(measure.time))).toEqual(['none', '3/4'])
      expect(mnx.parts[1]?.measures[0]?.sequences[0]?.content).toEqual([
        { duration: { base: 'whole' }, rest: {} },
      ])
    })

    test('leaves a whole rest its value where the time signature opens the next measure', () => {
      const whole = '<note><rest measure="yes"/><type>whole</type></note>'
      const forte =
        '<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>'
      const { mnx } = convertValid(parts([whole + backup(4) + forte + time(3), REST]))

      expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([
        { position: { fraction: [3, 4] } },
      ])
    })

    // A rest drawn as another value lasts that value.
    test('opens the next measure after a rest drawn as a dotted half', () => {
      const typed = '<note><rest measure="yes"/><type>half</type><dot/></note>'

      expect(
        readValid(parts([typed + time(3), REST])).globalMeasures.map((measure) =>
          named(measure.time),
        ),
      ).toEqual(['none', '3/4'])
    })
  })

  // Each voice is written from the start of the measure, so the statement
  // written last can be the earlier one.
  describe('different changes in two voices of a measure', () => {
    const key = (fifths: number, staff = '') =>
      `<attributes><key${staff && ` number="${staff}"`}><fifths>${String(fifths)}</fifths></key>` +
      '</attributes>'
    const voiced = (units: number, voice: number) =>
      '<note><pitch><step>C</step><octave>4</octave></pitch>' +
      `<duration>${String(units)}</duration><voice>${String(voice)}</voice></note>`
    const parted = (...measures: string[]) =>
      score(
        '<part id="P1">' +
          measures
            .map(
              (body, index) =>
                `<measure number="${String(index + 1)}">${index === 0 ? DIVISIONS : ''}${body}</measure>`,
            )
            .join('') +
          '</part>',
      )
    const inVoices = (late: string, early: string) =>
      voiced(12, 1) + late + voiced(4, 1) + backup(16) + voiced(8, 2) + '\n' + early + voiced(8, 2)
    const replaced = expect.stringContaining('A later one in this measure replaces it') as unknown
    const converted = expect.stringContaining('It is converted at the next measure') as unknown

    test('take the key stated later in time into the next measure', () => {
      const { score: result, warnings } = read(
        parted(key(0) + inVoices(key(2), key(1)), voiced(16, 1)),
      )

      expect(result.globalMeasures.map((measure) => measure.key)).toEqual([
        { fifths: 0 },
        { fifths: 2 },
      ])
      expect(warnings).toMatchObject([
        { code: 'unrepresentable:mid-measure-key', message: converted, context: { line: 1 } },
        { code: 'unrepresentable:mid-measure-key', message: replaced, context: { line: 2 } },
      ])
    })

    test('take the time signature stated later in time into the next measure', () => {
      const source = parted(time(4) + inVoices(time(3), time(2)), voiced(12, 1), voiced(12, 1))
      const { score: result, warnings } = read(source)

      expect(result.globalMeasures.map((measure) => measure.time?.count)).toEqual([4, 3, undefined])
      expect(
        timesInForce(parseXmlRoot(source).children)[0]!.map(({ inForce }) => inForce?.count),
      ).toEqual([4, 3, 3])
      expect(warnings).toMatchObject([
        { code: 'unrepresentable:mid-measure-time', message: converted, context: { line: 1 } },
        { code: 'unrepresentable:mid-measure-time', message: replaced, context: { line: 2 } },
      ])
    })

    test('take the one written last of two at one point', () => {
      const same = (first: string, second: string) =>
        voiced(8, 1) + first + voiced(8, 1) + backup(16) + voiced(8, 2) + second + voiced(8, 2)
      const source = parted(time(4) + same(key(2) + time(3), key(1) + time(2)), voiced(8, 1))

      expect(read(source).score.globalMeasures[1]).toMatchObject({
        key: { fifths: 1 },
        time: { count: 2 },
      })
      expect(timesInForce(parseXmlRoot(source).children)[0]![1]?.stated?.count).toBe(2)
    })

    // The changes are the same in both voices, so only the first is replaced.
    test('report each change once where both voices state all of them', () => {
      const both = (voice: number) =>
        voiced(4, voice) + key(1) + voiced(4, voice) + key(2) + voiced(8, voice)
      const { warnings } = read(parted(key(0) + both(1) + backup(16) + both(2), voiced(16, 1)))

      expect(warnings.map((w) => w.message)).toEqual([replaced, converted])
    })

    // What a staff has in force is the change latest in time, and one staff
    // stating it again leaves the staves in one key.
    test('leave each staff in the one stated later in time', () => {
      const { warnings } = read(
        parted(
          '<attributes><staves>2</staves></attributes>' + key(0) + inVoices(key(2), key(1)),
          key(2, '1') + voiced(16, 1),
        ),
      )

      expect(warnings.map((w) => w.code)).toEqual([
        'unrepresentable:mid-measure-key',
        'unrepresentable:mid-measure-key',
      ])
    })
  })

  // A <forward> of -4 divisions would take the cursor back to the start, and
  // the time signature after it would stand there.
  test('passes over a value the part reader refuses', () => {
    const source =
      '<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part>' +
      '</part-list><part id="P1">' +
      [
        '<attributes><divisions>4</divisions></attributes>' + time(2) + quarter + quarter,
        quarter + '<forward><duration>-4</duration></forward>' + threeFour + quarter,
      ]
        .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
        .join('') +
      '</part></score-partwise>'
    const named = (found: { count: number; unit: number } | undefined) =>
      found ? `${String(found.count)}/${String(found.unit)}` : 'none'
    const part = parseXmlRoot(source).children.find((found) => found.name === 'part')

    expect(timesInForce([part!])[0]!.map(({ inForce }) => named(inForce))).toEqual(['2/4', '2/4'])
    expect(readFailure(source).detail).toMatch(/^<duration> is -4, outside the range/)
  })
})
