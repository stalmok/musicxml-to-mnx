// The source-independent structural checks. Each reads the music once from
// the converter's MNX output and once from the MusicXML source, so the two
// can be compared. Nothing here uses the converter's own reader.
//
// One reading is shared, and is marked where it is: how a voice that sounds
// two sequences at once divides into them. MusicXML states the two in one
// <voice>, so both sides divide them the same way. Every pitch, its order in
// its sequence, and the note each syllable is sung on are still checked. The
// division itself is not.
//
// Used by the vendored corpus test and the full-corpus gate.

import type {
  ConversionWarning,
  MNXDocument,
  MNXLayoutStaff,
  MNXLyrics,
  MNXSequence,
  MNXSequenceItem,
  MNXStaffGroup,
} from '../../src/index.js'
import type { XmlElement } from '../../src/xml/parse.js'
import { BASE_LENGTHS, sounding, writtenLength } from './noteLengths.js'
import { asWritten, partPlaying } from './performers.js'

/**
 * Where each event of a sequence begins, as a fraction of a whole note from
 * the start of the measure. Walks into tuplets and grace groups. `scale`
 * carries the tuplet's ratio down to the events inside it.
 */
export function collectStarts(
  items: readonly MNXSequenceItem[],
  at: number,
  scale: number,
  into: Set<string>,
): number {
  for (const item of items) {
    if ('type' in item && item.type === 'tuplet') {
      const outer = writtenLength(item.outer.duration) * item.outer.multiple
      const inner = writtenLength(item.inner.duration) * item.inner.multiple
      collectStarts(item.content, at, (scale * outer) / inner, into)
      at += outer * scale
      continue
    }
    // The notes of a two-note tremolo begin one outer unit apart, whatever
    // value they are written with.
    if ('type' in item && item.type === 'tremolo') {
      const unit = writtenLength(item.outer.duration) * scale
      item.content.forEach((_, index) => {
        into.add((at + index * unit).toFixed(9))
      })
      at += unit * item.outer.multiple
      continue
    }
    // A grace note takes none of the time of the event it ornaments, so it
    // begins where that event does.
    if ('type' in item && item.type === 'grace') {
      into.add(at.toFixed(9))
      continue
    }
    if ('type' in item && item.type === 'space') {
      at += (item.duration[0] / item.duration[1]) * scale
      continue
    }
    into.add(at.toFixed(9))
    at += writtenLength(item.duration) * scale
  }
  return at
}

interface Pitch {
  step: string
  octave: number
  alter: number
}

function pitchKey(pitch: Pitch): string {
  return `${pitch.step}${String(pitch.octave)}${pitch.alter === 0 ? '' : `(${String(pitch.alter)})`}`
}

/**
 * An alteration as MNX states it. MNX counts whole semitones, so a microtone
 * takes the nearest whole alteration, and a half-way one the smaller.
 */
function statedAlter(alter: number): number {
  if (Number.isInteger(alter)) return alter
  return Math.sign(alter) * Math.ceil(Math.abs(alter) - 0.5) || 0
}

/** How many notes in the source are altered by a fraction of a semitone. */
export function sourceMicrotones(root: XmlElement): number {
  let count = 0
  for (const part of root.children.filter((c) => c.name === 'part')) {
    for (const measure of part.children.filter((c) => c.name === 'measure')) {
      for (const note of measure.children.filter((c) => c.name === 'note')) {
        const alter = note.children
          .find((c) => c.name === 'pitch')
          ?.children.find((c) => c.name === 'alter')
          ?.rawText.trim()
        if (alter !== undefined && !Number.isInteger(Number(alter))) count += 1
      }
    }
  }
  return count
}

/** One line per part and measure: each line's pitches in order, the lines
 * sorted. The source interleaves a measure's voices through its cursor while
 * MNX states each on its own, so the order of the lines may differ. A lost,
 * changed, or reordered pitch within a line still shows.
 *
 * A line that sounds no pitch is left out. The converter drops a redundant
 * rest, such as a rest laid over a rest that fills the measure, and reports
 * it. Counting silent lines would mean repeating each of those rules here. */
function measureLine(part: number, measure: number, voices: readonly string[]): string {
  const sounded = voices.filter((voice) => voice !== '')
  return `part ${String(part + 1)} measure ${String(measure + 1)}: ${sounded.sort().join(' | ')}`
}

/**
 * The rounding margin for line positions. Positions in this file are floats
 * in whole notes, so a line is free where the cursor is within this margin of
 * its end. The smallest value any real score writes is far larger.
 */
const SETTLED = 1e-9

/** One line a voice sounds, and how far through the measure it has run. */
interface SourceLine {
  end: number
  pitches: string[]
}

/** The lines one <voice> sounds, and the one a note joins by default. */
interface VoiceLines {
  lines: SourceLine[]
  active: number
  /**
   * A grace group read into the line the voice last sounded in, waiting for
   * the note it leads into. `at` is its position and `from` is where its
   * pitches begin in that line, so it can move with its note to another line.
   */
  grace: { at: number; from: number } | undefined
}

/**
 * Every pitch in the converted document, one line per part and measure. A
 * note of a transposing part stating written.diatonicDelta is moved by it, so
 * every note is read at the spelling MNX moves by the part's flip alone. MNX
 * reads no written spelling in a part at concert pitch.
 */
export function pitchesOf(document: MNXDocument): string[] {
  const lines: string[] = []
  const playing = partPlaying(document)
  asWritten(document).parts.forEach((part, partIndex) => {
    part.measures.forEach((measure, measureIndex) => {
      const voices = measure.sequences.map((sequence) => {
        const found: string[] = []
        const walk = (items: readonly MNXSequenceItem[]): void => {
          for (const item of items) {
            if (
              'type' in item &&
              (item.type === 'tuplet' || item.type === 'grace' || item.type === 'tremolo')
            ) {
              walk(item.content)
              continue
            }
            if ('notes' in item && item.notes) {
              for (const note of item.notes) {
                found.push(
                  pitchKey(
                    respelled(
                      { ...note.pitch, alter: note.pitch.alter ?? 0 },
                      playing(partIndex, measureIndex)?.transposition
                        ? (note.written?.diatonicDelta ?? 0)
                        : 0,
                    ),
                  ),
                )
              }
            }
          }
        }
        walk(sequence.content)
        return found.join(' ')
      })
      lines.push(measureLine(partIndex, measureIndex, voices))
    })
  })
  return lines
}

/** The steps in order, and the semitone each of them sits at. */
const STEP_ORDER = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
const STEP_SEMITONES = [0, 2, 4, 5, 7, 9, 11]

/**
 * A part's <transpose>, in MusicXML's direction: the staff steps and half
 * steps from the pitch the player reads to the pitch the instrument sounds.
 * Undefined for a part at concert pitch.
 */
interface SourceTranspose {
  steps: number
  semitones: number
}

/**
 * The staff steps of the usual interval for 0 to 11 half steps: 5 is a fourth,
 * so 3 steps. The converter reads a tritone as a fourth, with a warning.
 */
const USUAL_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6]

function usualSteps(semitones: number): number {
  const size = Math.abs(semitones)
  const steps = (USUAL_STEPS[size % 12] ?? 0) + 7 * Math.floor(size / 12)
  return semitones < 0 ? -steps : steps
}

/**
 * The first <transpose> an <attributes> states. A part can change instrument
 * partway through a measure, so this is read as the measure is walked. MusicXML
 * does not require <diatonic>.
 */
function statedTranspose(attributes: XmlElement): SourceTranspose | undefined {
  for (const transpose of attributes.children.filter((c) => c.name === 'transpose')) {
    const number = (name: string) => {
      const text = transpose.children.find((c) => c.name === name)?.rawText.trim() ?? ''
      return text === '' ? undefined : Number(text)
    }
    const octaves = number('octave-change') ?? 0
    const semitones = number('chromatic') ?? 0
    return {
      steps: (number('diatonic') ?? usualSteps(semitones)) + 7 * octaves,
      semitones: semitones + 12 * octaves,
    }
  }
  return undefined
}

/**
 * The pitch a written note sounds on a transposing instrument. The staff
 * steps set the letter, and the half steps set the alteration, so a written
 * E-flat on a B-flat clarinet sounds a D-flat and not a C-sharp.
 */
function sounded(
  pitch: { step: string; octave: number; alter: number },
  transpose: SourceTranspose | undefined,
): { step: string; octave: number; alter: number } {
  if (!transpose) return pitch
  const index = STEP_ORDER.indexOf(pitch.step)
  const steps = pitch.octave * 7 + index + transpose.steps
  const octave = Math.floor(steps / 7)
  const stepIndex = ((steps % 7) + 7) % 7
  const semitones =
    pitch.octave * 12 + (STEP_SEMITONES[index] ?? 0) + pitch.alter + transpose.semitones

  return {
    step: STEP_ORDER[stepIndex] ?? 'C',
    octave,
    alter: semitones - (octave * 12 + (STEP_SEMITONES[stepIndex] ?? 0)),
  }
}

/** The same pitch spelled `letters` steps higher on the staff. */
function respelled(
  pitch: { step: string; octave: number; alter: number },
  letters: number,
): { step: string; octave: number; alter: number } {
  const index = STEP_ORDER.indexOf(pitch.step)
  const steps = pitch.octave * 7 + index + letters
  const octave = Math.floor(steps / 7)
  const stepIndex = ((steps % 7) + 7) % 7
  const semitones = pitch.octave * 12 + (STEP_SEMITONES[index] ?? 0) + pitch.alter
  return {
    step: STEP_ORDER[stepIndex] ?? 'C',
    octave,
    alter: semitones - (octave * 12 + (STEP_SEMITONES[stepIndex] ?? 0)),
  }
}

/**
 * How many letters MNX moves each note of a part when it draws the part at
 * written pitch, measure by measure. Where the part's keyFifthsFlipAt flips
 * the transposed key signature by twelve fifths, MNX moves every note by one
 * letter as well: one up where twelve are taken off, one down where they are
 * added. A key no measure states yet is C major.
 */
export function flipLetters(document: MNXDocument): (part: number, measure: number) => number {
  const concertKeys: number[] = []
  let inForce = 0
  for (const measure of document.global.measures) {
    inForce = measure.key?.fifths ?? inForce
    concertKeys.push(inForce)
  }
  const playing = partPlaying(document)
  return (part, measure) => {
    const transposition = playing(part, measure)?.transposition
    const flipAt = transposition?.keyFifthsFlipAt
    if (!transposition || flipAt === undefined) return 0
    const { staffDistance, halfSteps } = transposition.interval
    const transposed = (concertKeys[measure] ?? inForce) + 7 * halfSteps - 12 * staffDistance
    if (flipAt >= 0) return transposed >= flipAt ? 1 : 0
    return transposed <= flipAt ? -1 : 0
  }
}

// The losses that leave a part drawing a key other than the one its source
// states, each reported where it happens.
const KEY_LOSSES: ReadonlySet<string> = new Set([
  'unrepresentable:per-staff-key',
  'unrepresentable:mid-measure-key',
  'unrepresentable:non-traditional-key',
  'unrepresentable:per-staff-transposition',
  'unsupported:transposition-change',
  'inconsistent:key',
])

/**
 * Where the key signature a part draws is not the one its source has in
 * force, one line per part and measure. MNX draws a part's key as the score's
 * concert key moved by the part's interval, flipped by twelve fifths past its
 * keyFifthsFlipAt. A key no measure states yet is C major. Parts with a key
 * loss reported are passed over, and so are measures before the source
 * states a key.
 *
 * Parts that disagree about the key are reported where the disagreement
 * starts, against one of them, though any part can be the one drawing a key
 * it is not in. So from a measure where they are reported, a part drawn in
 * another key is passed over until it states a key it is drawn in.
 */
export function drawnKeyDisagreements(
  document: MNXDocument,
  root: XmlElement,
  warnings: readonly ConversionWarning[],
): string[] {
  const lost = new Set(warnings.filter((w) => KEY_LOSSES.has(w.code)).map((w) => w.context.part))
  const disagreeAt = new Set(
    warnings
      .filter((w) => w.code === 'unrepresentable:cross-part-key')
      .map((w) => (w.context.measure ?? 0) - 1),
  )
  const concertKeys: number[] = []
  let concert = 0
  for (const measure of document.global.measures) {
    concert = measure.key?.fifths ?? concert
    concertKeys.push(concert)
  }
  const disagreements: string[] = []
  const playing = partPlaying(document)
  root.children
    .filter((c) => c.name === 'part')
    .forEach((part, partIndex) => {
      const id = part.attributes['id'] ?? ''
      if (lost.has(id)) return
      let stated: number | undefined
      // A key written after a note of its measure, as at the barline before a
      // change, is in force from the next measure.
      let next: number | undefined
      let disagreeing = false
      part.children
        .filter((c) => c.name === 'measure')
        .forEach((measure, measureIndex) => {
          let states = next !== undefined
          stated = next ?? stated
          next = undefined
          let sounded = false
          for (const item of measure.children) {
            if (item.name === 'note') sounded = true
            if (item.name !== 'attributes') continue
            for (const key of item.children.filter((c) => c.name === 'key')) {
              const fifths = key.children.find((c) => c.name === 'fifths')
              if (!fifths) continue
              if (sounded) next = Number(fifths.rawText.trim())
              else [stated, states] = [Number(fifths.rawText.trim()), true]
            }
          }
          const transposition = playing(partIndex, measureIndex)?.transposition
          if (disagreeAt.has(measureIndex)) disagreeing = true
          if (stated === undefined) return
          let drawn = concertKeys[measureIndex] ?? concert
          if (transposition) {
            const { staffDistance, halfSteps } = transposition.interval
            drawn += 7 * halfSteps - 12 * staffDistance
            const flipAt = transposition.keyFifthsFlipAt
            if (flipAt !== undefined && flipAt >= 0 && drawn >= flipAt) drawn -= 12
            if (flipAt !== undefined && flipAt < 0 && drawn <= flipAt) drawn += 12
          }
          if (drawn === stated) {
            if (states) disagreeing = false
          } else if (!disagreeing) {
            disagreements.push(
              `${id} measure ${String(measureIndex + 1)}: draws ${String(drawn)} fifths, ` +
                `the source ${String(stated)}`,
            )
          }
        })
    })
  return disagreements
}

/** What an element states as its <duration>, in divisions. */
function divisionsLasted(item: XmlElement): number {
  return Number(item.children.find((c) => c.name === 'duration')?.rawText.trim() ?? '0')
}

/**
 * The <transpose> statements of a measure in time, which is where MusicXML has
 * them take effect. The grace notes written just before one at its point sound
 * by the one before it.
 */
function transposesInTime(
  measure: XmlElement,
  divisionsBefore: number,
): { at: number; stated: SourceTranspose; graceNotes: ReadonlySet<XmlElement> }[] {
  const found: ReturnType<typeof transposesInTime> = []
  let divisions = divisionsBefore
  let position = 0
  let graceNotes = new Set<XmlElement>()
  for (const item of measure.children) {
    const has = (name: string) => item.children.some((c) => c.name === name)
    if (item.name === 'attributes') {
      const count = item.children.find((c) => c.name === 'divisions')?.rawText.trim()
      if (count) divisions = Number(count)
      const stated = statedTranspose(item)
      if (stated) found.push({ at: Math.max(0, position), stated, graceNotes })
    } else if (item.name === 'note' && has('grace')) {
      graceNotes = new Set([...graceNotes, item])
    } else if (item.name === 'note' || item.name === 'backup' || item.name === 'forward') {
      graceNotes = new Set()
      if (has('chord')) continue
      if (item.name === 'note') position = Math.max(0, position)
      position += ((item.name === 'backup' ? -1 : 1) * divisionsLasted(item)) / (divisions * 4)
    }
  }
  return found.sort((a, b) => a.at - b.at)
}

/**
 * Every pitch in the source, one line per part and measure, read from the
 * XML.
 *
 * A transposing part is written at the pitch its player reads, and MNX states
 * the pitch the instrument sounds, so <transpose> is applied here. Where MNX
 * moves the part's notes by a letter to draw them, `letters` says so, and the
 * pitch is moved back: the note MNX must state is the one it draws as the
 * source wrote it.
 */
export function sourcePitches(
  root: XmlElement,
  letters: (part: number, measure: number) => number,
): string[] {
  const lines: string[] = []
  root.children
    .filter((c) => c.name === 'part')
    .forEach((part, partIndex) => {
      let transpose: SourceTranspose | undefined
      let divisions = 1
      part.children
        .filter((c) => c.name === 'measure')
        .forEach((measure, measureIndex) => {
          // Grouped by voice, and within a voice by the lines it sounds at
          // once. A voice is usually one line, but closed-score hymnals write
          // two lines in one <voice>, laid over each other with <backup>. A
          // note written where its voice is still sounding goes to another
          // line: the one the voice last sounded in if it has room, then the
          // first line with room, then a new line.
          //
          // Order within a line is document order. Some exports (Sibelius)
          // state no <voice> on a chord member, so a chord note without one
          // takes the voice in force. A chord member or a grace note does not
          // choose a line: it joins the note it was written against.
          const byVoice = new Map<string, VoiceLines>()
          let voiceInForce = ''
          let position = 0
          const transposes = transposesInTime(measure, divisions)
          const opening = transpose
          transpose = transposes.at(-1)?.stated ?? transpose
          let noteStart = 0

          for (const item of measure.children) {
            const durationOf = () => divisionsLasted(item) / (divisions * 4)

            if (item.name === 'attributes') {
              const stated = item.children.find((c) => c.name === 'divisions')?.rawText.trim()
              if (stated) divisions = Number(stated)
              continue
            }
            if (item.name === 'backup') {
              position -= durationOf()
              continue
            }
            if (item.name === 'forward') {
              position += durationOf()
              continue
            }
            if (item.name !== 'note') continue

            const isChord = item.children.some((c) => c.name === 'chord')
            const isGrace = item.children.some((c) => c.name === 'grace')
            const stated = item.children.find((c) => c.name === 'voice')?.rawText.trim() ?? ''
            const voice = stated === '' && isChord ? voiceInForce : stated
            if (!isChord) voiceInForce = voice

            const held = byVoice.get(voice) ?? { lines: [], active: 0, grace: undefined }
            byVoice.set(voice, held)

            if (!isChord && !isGrace) {
              // A note written before the measure starts is written at the
              // start, as the converter does.
              position = Math.max(0, position)
              noteStart = position
              const duration = durationOf()
              const free = (line: SourceLine) => line.end <= position + SETTLED
              const last = held.lines[held.active]
              let index = last && free(last) ? held.active : held.lines.findIndex(free)
              if (index === -1) {
                index = held.lines.length
                held.lines.push({ end: 0, pitches: [] })
              }
              // A grace group waiting at this note's position leads into it,
              // so it goes to the note's line.
              const waiting = held.grace
              if (waiting && index !== held.active && Math.abs(waiting.at - position) <= SETTLED) {
                const led = held.lines[held.active]
                if (led)
                  (held.lines[index] as SourceLine).pitches.push(
                    ...led.pitches.splice(waiting.from),
                  )
              }
              held.grace = undefined
              ;(held.lines[index] as SourceLine).end = position + duration
              held.active = index
              position += duration
            } else if (isGrace && !isChord) {
              noteStart = Math.max(0, position)
              // A group taking its time from the note before it is drawn
              // after that note and stays in that note's line.
              const stealsPrevious =
                item.children.find((c) => c.name === 'grace')?.attributes['steal-time-previous'] !==
                undefined
              if (stealsPrevious) held.grace = undefined
              else if (!held.grace || Math.abs(held.grace.at - position) > SETTLED) {
                held.grace = { at: position, from: held.lines[held.active]?.pitches.length ?? 0 }
              }
            }

            const line = (held.lines[held.active] ??= { end: 0, pitches: [] })
            const pitch = item.children.find((c) => c.name === 'pitch')
            if (!pitch) continue
            const text = (name: string) =>
              pitch.children.find((c) => c.name === name)?.rawText.trim() ?? ''
            line.pitches.push(
              pitchKey(
                respelled(
                  sounded(
                    {
                      step: text('step'),
                      octave: Number(text('octave')),
                      alter: text('alter') === '' ? 0 : statedAlter(Number(text('alter'))),
                    },
                    transposes
                      .filter(
                        ({ at, graceNotes }) => at <= noteStart + SETTLED && !graceNotes.has(item),
                      )
                      .at(-1)?.stated ?? opening,
                  ),
                  -letters(partIndex, measureIndex),
                ),
              ),
            )
          }

          lines.push(
            measureLine(
              partIndex,
              measureIndex,
              [...byVoice.values()].flatMap((held) =>
                held.lines.map((line) => line.pitches.join(' ')),
              ),
            ),
          )
        })
    })
  return lines
}

/**
 * How long each measure of each part sounds in the source, in whole notes.
 * Follows MusicXML's cursor: notes advance it, chord notes and grace notes do
 * not, and <backup> and <forward> move it. Each duration is converted at the
 * divisions in force, because <divisions> can change in the middle of a
 * measure. Only a note extends the measured length: a <forward> past the last
 * note skips time with nothing written in it.
 *
 * A <backup> can go back past the start of the measure. The cursor follows
 * it, because a <forward> can bring it back, but a note written before the
 * start is written at the start, as the converter does. A chord note joins
 * the event before it and does not stand at the cursor.
 *
 * Some exporters write the first measure of a multi-measure rest twice over:
 * rests that each state a <type>, from the measure start, then one rest with
 * no <type> lasting as long again, in a voice that sounds no note in the
 * measure. That rest writes nothing new, so it adds no time.
 */
export function sourceMeasureLengths(root: XmlElement): number[][] {
  const perPart: number[][] = []

  for (const part of root.children.filter((c) => c.name === 'part')) {
    const lengths: number[] = []
    let divisions = 1

    for (const measure of part.children.filter((c) => c.name === 'measure')) {
      let position = 0
      let furthest = 0
      const opensMultimeasureRest = measure.children.some(
        (c) =>
          c.name === 'attributes' &&
          c.children.some(
            (style) =>
              style.name === 'measure-style' &&
              style.children.some((rest) => rest.name === 'multiple-rest'),
          ),
      )
      const sounding = new Set(
        measure.children
          .filter(
            (c) =>
              c.name === 'note' && !c.children.some((n) => n.name === 'rest' || n.name === 'chord'),
          )
          .map((c) => c.children.find((n) => n.name === 'voice')?.rawText.trim() ?? ''),
      )
      // Where each voice's rests run to, while the voice has written only
      // rests one after another from the measure start.
      const restsTo = new Map<string, number | false>()
      const typeless = new Set<string>()

      for (const item of measure.children) {
        const durationOf = () =>
          Number(item.children.find((c) => c.name === 'duration')?.rawText.trim() ?? '0') /
          (divisions * 4)

        if (item.name === 'attributes') {
          const stated = item.children.find((c) => c.name === 'divisions')?.rawText.trim()
          if (stated) divisions = Number(stated)
        } else if (item.name === 'backup') {
          position -= durationOf()
        } else if (item.name === 'forward') {
          position += durationOf()
        } else if (item.name === 'note') {
          const isChord = item.children.some((c) => c.name === 'chord')
          const isGrace = item.children.some((c) => c.name === 'grace')
          const isRest = item.children.some((c) => c.name === 'rest')
          const voice = item.children.find((c) => c.name === 'voice')?.rawText.trim() ?? ''
          const statesType = item.children.some((c) => c.name === 'type')
          const startsAt = Math.max(0, position)
          const rested = restsTo.get(voice) ?? (startsAt === 0 ? 0 : false)
          const follows = rested !== false && Math.abs(startsAt - rested) <= 1e-9
          const repeats =
            opensMultimeasureRest &&
            isRest &&
            !isChord &&
            !isGrace &&
            !sounding.has(voice) &&
            follows &&
            !typeless.has(voice) &&
            !statesType &&
            Math.abs(durationOf() - rested) <= 1e-9
          if (repeats) continue
          if (isRest && !statesType) typeless.add(voice)
          if (!isChord) {
            restsTo.set(voice, isRest && !isGrace && follows ? rested + durationOf() : false)
          }
          // A chord note joins the event before it, so it does not move a
          // cursor that is before the measure start.
          if (!isChord) position = Math.max(0, position)
          if (!isChord && !isGrace) position += durationOf()
          furthest = Math.max(furthest, position)
        }
      }
      lengths.push(furthest)
    }
    perPart.push(lengths)
  }
  return perPart
}

/**
 * How long a sequence runs in silence inside the tuplet it ends on, at the
 * time that silence takes. A bracket completed by the silence after it
 * states that silence inside itself.
 */
function bracketedSilence(items: readonly MNXSequenceItem[], inTuplet = false): number {
  let silence = 0
  for (const item of [...items].reverse()) {
    if ('type' in item && item.type === 'space' && inTuplet) {
      silence += sounding(item)
      continue
    }
    if (!('type' in item) || item.type !== 'tuplet') break
    const held = item.content.reduce((sum, inner) => sum + sounding(inner), 0)
    const inside = bracketedSilence(item.content, true)
    silence += (inside * sounding(item)) / held
    if (inside < held - 1e-9) break
  }
  return silence
}

/**
 * The voices that warnings with the given codes name, keyed by part and
 * measure as "partIndex:measureIndex", both from zero. A warning names its
 * <note> by line, and the voice is that note's: a chord note is in the voice
 * of the note it joins, whatever <voice> it states, and any other note with
 * no <voice> is in the unnamed voice, written ''. Where no single voice is at that line,
 * the warning names every voice of the measure, written undefined.
 */
function voicesWarned(
  root: XmlElement,
  warnings: readonly ConversionWarning[],
  codes: readonly ConversionWarning['code'][],
  ignores: (warning: ConversionWarning, notes: readonly XmlElement[]) => boolean = () => false,
): Map<string, Set<string | undefined>> {
  const parts = root.children.filter((c) => c.name === 'part')
  const indexOfPart = new Map(parts.map((part, index) => [part.attributes['id'], index]))
  const named = new Map<string, Set<string | undefined>>()

  for (const warning of warnings) {
    if (!codes.includes(warning.code)) continue
    const partIndex = indexOfPart.get(warning.context.part)
    const measureIndex = (warning.context.measure ?? 0) - 1
    if (partIndex === undefined || measureIndex < 0) continue
    const measure = parts[partIndex]?.children.filter((c) => c.name === 'measure')[measureIndex]

    let inForce = ''
    const atLine = new Set<string>()
    const notes: XmlElement[] = []
    for (const note of measure?.children.filter((c) => c.name === 'note') ?? []) {
      const stated = note.children.find((c) => c.name === 'voice')?.rawText.trim() ?? ''
      const isChord = note.children.some((c) => c.name === 'chord')
      const own = isChord ? inForce : stated
      if (!isChord) inForce = own
      if (note.line === warning.context.line) {
        atLine.add(own)
        notes.push(note)
      }
    }
    if (ignores(warning, notes)) continue

    const key = `${String(partIndex)}:${String(measureIndex)}`
    const voices = named.get(key) ?? new Set()
    voices.add(atLine.size === 1 ? [...atLine][0] : undefined)
    named.set(key, voices)
  }
  return named
}

/** Every voice name the notes of a part state, in any measure. */
function statedVoices(part: XmlElement): Set<string> {
  const notes = part.children
    .filter((c) => c.name === 'measure')
    .flatMap((measure) => measure.children.filter((c) => c.name === 'note'))
  return new Set(
    notes.flatMap((note) => {
      const voice = note.children.find((c) => c.name === 'voice')
      return voice ? [voice.rawText.trim()] : []
    }),
  )
}

/**
 * The voice the source names for a sequence. A name the part's source states
 * is its own. Any other name is built for a line laid over a voice: "1.2" for
 * one laid over voice "1".
 */
function sourceVoiceOf(voice: string, stated: ReadonlySet<string>): string {
  return stated.has(voice) ? voice : voice.slice(0, voice.lastIndexOf('.'))
}

/**
 * The voices whose events the converter does not place by the source's
 * durations. A note whose written value disagrees with its <duration> keeps
 * its written value, with an inconsistent:duration warning. A bracket whose
 * ratio no pair of note values states takes a time the source does not give
 * its notes, with an unrepresentable:tuplet-ratio warning. Either moves what
 * follows in that voice and measure, and nothing in any other.
 */
export interface MisplacedVoices {
  /** Whether the source voice is misplaced in the part's measure. */
  source(partIndex: number, measureIndex: number, voice: string): boolean
  /** Whether the voice of an MNX sequence is misplaced in the part's measure. */
  sequence(partIndex: number, measureIndex: number, voice: string | undefined): boolean
  /** Whether any voice is misplaced in the part's measure. */
  measure(partIndex: number, measureIndex: number): boolean
}

export function misplacedVoices(
  root: XmlElement,
  warnings: readonly ConversionWarning[],
): MisplacedVoices {
  // A chord member is placed with the note it joins, so a duration of its
  // own moves nothing.
  const chordMember = (warning: ConversionWarning, notes: readonly XmlElement[]) =>
    warning.code === 'inconsistent:duration' &&
    notes.length > 0 &&
    notes.every((note) => note.children.some((c) => c.name === 'chord'))
  const named = voicesWarned(
    root,
    warnings,
    ['inconsistent:duration', 'unrepresentable:tuplet-ratio'],
    chordMember,
  )
  const stated = root.children.filter((c) => c.name === 'part').map(statedVoices)
  const source = (partIndex: number, measureIndex: number, voice: string) => {
    const voices = named.get(`${String(partIndex)}:${String(measureIndex)}`)
    return voices !== undefined && (voices.has(undefined) || voices.has(voice))
  }
  return {
    source,
    sequence: (partIndex, measureIndex, voice) =>
      source(
        partIndex,
        measureIndex,
        sourceVoiceOf(voice ?? '', stated[partIndex] ?? new Set<string>()),
      ),
    measure: (partIndex, measureIndex) => named.has(`${String(partIndex)}:${String(measureIndex)}`),
  }
}

/** Whether every note of a measure is a rest that fills it and is not drawn. */
function holdsOnlyHiddenMeasureRests(measure: XmlElement | undefined): boolean {
  const notes = measure?.children.filter((c) => c.name === 'note') ?? []
  return (
    notes.length > 0 &&
    notes.every(
      (note) =>
        note.attributes['print-object'] === 'no' &&
        note.children.find((c) => c.name === 'rest')?.attributes['measure'] === 'yes',
    )
  )
}

/** Whether a sequence is one space of the given length. */
function isSpaceOf({ content }: MNXSequence, length: number): boolean {
  const [only] = content
  return (
    content.length === 1 &&
    only !== undefined &&
    'type' in only &&
    only.type === 'space' &&
    Math.abs(sounding(only) - length) <= 1e-9
  )
}

/**
 * Every measure whose converted length disagrees with the source's, part by
 * part. A measure is as long as its longest sequence.
 *
 * Two converter rules change a measure's length. First, a bracket that closes
 * short of its ratio takes in the silence after it up to the barline, which
 * in a part written shorter than the others is past where the part runs. So a
 * measure may run past the source, but only in that silence, and only to the
 * barline: the time signature, or where the part runs further. A pickup's
 * barline is where its longest part ends. Second, a bracket whose ratio no
 * pair of note values states either takes a time the source does not give its
 * notes, with an unrepresentable:tuplet-ratio warning, or is dropped so its
 * notes take their written time. A voice the converter does not place by the
 * source's durations (see MisplacedVoices) is skipped in its measure, and
 * every other voice there may run no further than the source.
 *
 * A rest that fills the measure lasts as long as the time signature, whatever
 * duration the source gives it. Drawn, it is a full-measure rest. Hidden, it is
 * a space.
 */
export function measureLengthDisagreements(
  document: MNXDocument,
  root: XmlElement,
  warnings: readonly ConversionWarning[],
): string[] {
  const lengths = sourceMeasureLengths(root)
  const misplaced = misplacedVoices(root, warnings)
  const found: string[] = []
  let time: { count: number; unit: number } | undefined

  const sourceParts = root.children.filter((c) => c.name === 'part')
  const firstPart = sourceParts[0]
  const sourceMeasures = firstPart?.children.filter((c) => c.name === 'measure') ?? []

  document.global.measures.forEach((global, measureIndex) => {
    time = global.time ?? time
    // A pickup ends where its music does: the time signature counts from the
    // barline after it. Every part writes the pickup, so the first part is
    // enough.
    const pickup = sourceMeasures[measureIndex]?.attributes['implicit'] === 'yes'
    const signature = pickup
      ? Math.max(...lengths.map((part) => part[measureIndex] ?? 0))
      : time
        ? time.count / time.unit
        : 0

    asWritten(document).parts.forEach((part, partIndex) => {
      const measure = part.measures[measureIndex]
      // A full-measure rest states no length of its own. The time signature
      // does.
      if (!measure || measure.sequences.some((sequence) => sequence.fullMeasure)) return

      const inSource = lengths[partIndex]?.[measureIndex] ?? 0
      const written = sourceParts[partIndex]?.children.filter((c) => c.name === 'measure')
      if (
        holdsOnlyHiddenMeasureRests(written?.[measureIndex]) &&
        measure.sequences.every((sequence) => isSpaceOf(sequence, signature))
      ) {
        return
      }
      const barline = Math.max(signature, inSource)
      const at = `part ${String(partIndex + 1)} measure ${String(measureIndex + 1)}`
      const totals = measure.sequences.map((sequence) =>
        sequence.content.reduce((sum, item) => sum + sounding(item), 0),
      )
      // Past the source only in the silence a bracket ends on, and only to the
      // barline.
      const overruns = (sequence: MNXSequence, total: number) =>
        total > inSource + 1e-9 &&
        (total - bracketedSilence(sequence.content) > inSource + 1e-9 || total > barline + 1e-9)

      if (misplaced.measure(partIndex, measureIndex)) {
        measure.sequences.forEach((sequence, index) => {
          if (misplaced.sequence(partIndex, measureIndex, sequence.voice)) return
          const total = totals[index] ?? 0
          if (overruns(sequence, total)) {
            found.push(
              `${at}: voice ${String(index + 1)} runs ${String(total)} ` +
                `against ${String(inSource)} in the source`,
            )
          }
        })
        return
      }

      const converted = Math.max(0, ...totals)
      if (Math.abs(converted - inSource) <= 1e-9) return
      const silentPast =
        converted > inSource &&
        measure.sequences.every((sequence, index) => !overruns(sequence, totals[index] ?? 0))
      if (silentPast) return

      found.push(`${at}: ${String(converted)} against ${String(inSource)} in the source`)
    })
  })
  return found
}

/**
 * The written length of a sequence's items, in whole notes, which a tuplet
 * around them must count. A nested tuplet or a tremolo counts for the time it
 * takes, as MNX counts it. A grace group counts for none.
 */
function writtenExtent(items: readonly MNXSequenceItem[]): number {
  let total = 0
  for (const item of items) {
    if ('type' in item && item.type === 'grace') continue
    if ('type' in item && item.type === 'space') {
      total += item.duration[0] / item.duration[1]
      continue
    }
    if ('type' in item && (item.type === 'tuplet' || item.type === 'tremolo')) {
      total += writtenLength(item.outer.duration) * item.outer.multiple
      continue
    }
    total += writtenLength(item.duration)
  }
  return total
}

/**
 * Whether any tuplet in these items holds something other than what its inner
 * counts. MNX advances the sequence cursor by a tuplet's outer, and its
 * content must come to inner. The schema checks the shape of a ratio, not the
 * arithmetic.
 *
 * Only a tuplet holds another. A tremolo and a grace group hold events.
 */
export function holdsUnderfilledTuplet(items: readonly MNXSequenceItem[]): boolean {
  for (const item of items) {
    if ('type' in item && item.type === 'tuplet') {
      const inner = writtenLength(item.inner.duration) * item.inner.multiple
      if (Math.abs(writtenExtent(item.content) - inner) > 1e-9) return true
      if (holdsUnderfilledTuplet(item.content)) return true
    }
  }
  return false
}

/** The measures holding such a tuplet, keyed as the length checks index. */
export function underfilledTuplets(document: MNXDocument): Set<string> {
  const found = new Set<string>()

  asWritten(document).parts.forEach((part, partIndex) => {
    part.measures?.forEach((measure, measureIndex) => {
      for (const sequence of measure.sequences ?? []) {
        if (holdsUnderfilledTuplet(sequence.content)) {
          found.add(`${String(partIndex)}:${String(measureIndex)}`)
        }
      }
    })
  })
  return found
}

/**
 * Where an event begins: its voice, the line of that voice it is in, and its
 * time from the measure start. The line is counted in the measure, from 0.
 */
interface Place {
  part: number
  measure: number
  voice: string
  line: number
  at: number
}

/** An event of the converted document, and where in the score it stands. */
interface PlacedEvent {
  item: { id?: string; slurs?: { target: string }[]; lyrics?: MNXLyrics }
  place: Place
  grace: boolean
}

/**
 * Every event of the converted document with the place it begins. Walks each
 * voice's sequence, because a slur can run between voices.
 */
function placedEvents(document: MNXDocument): PlacedEvent[] {
  const placed: PlacedEvent[] = []

  asWritten(document).parts.forEach((part, partIndex) => {
    part.measures?.forEach((measure, measureIndex) => {
      measure.sequences?.forEach((sequence, line) => {
        const where = { part: partIndex, measure: measureIndex, voice: sequence.voice ?? '', line }
        placeEvents(sequence.content, 0, 1, (item, at, grace) => {
          placed.push({ item, place: { ...where, at }, grace })
        })
      })
    })
  })
  return placed
}

function place(part: number, measure: number, at: number): string {
  return `part ${String(part + 1)} measure ${String(measure + 1)} at ${rounded(at).toFixed(9)}`
}

function rounded(at: number): number {
  // Cursor arithmetic on one side can go back to the measure start and end
  // just below zero, which prints with a minus sign. Rounding makes the two
  // sides agree.
  const near = Math.round(at * 1e9) / 1e9
  return near === 0 ? 0 : near
}

/**
 * The source voice a converter's voice name stands for in a measure where
 * the converter gives a tuplet another time than the source's written values
 * give its notes. Undefined in every other voice and measure. Parts and
 * measures count from zero.
 */
export type Retimed = (part: number, measure: number, voice: string) => string | undefined

const RETIMING = [
  'unrepresentable:tuplet-ratio',
  'inconsistent:tuplet',
  'missing:time-modification',
] as const satisfies readonly ConversionWarning['code'][]

/** The voices the tuplet warnings name, as Retimed reads them. */
export function retimedVoices(root: XmlElement, warnings: readonly ConversionWarning[]): Retimed {
  const stated = root.children.filter((c) => c.name === 'part').map(statedVoices)
  const named = voicesWarned(root, warnings, RETIMING)
  return (part, measure, voice) => {
    const own = sourceVoiceOf(voice, stated[part] ?? new Set())
    const inMeasure = named.get(`${String(part)}:${String(measure)}`)
    const warned = inMeasure !== undefined && (inMeasure.has(undefined) || inMeasure.has(own))
    return warned ? own : undefined
  }
}

const NOTHING_RETIMED: Retimed = () => undefined

/**
 * Names each place. A place in a retimed voice is named by its order among
 * the given places of its line, from 1. Every event but a grace note must be
 * among them, so a syllable moved to another note shows. The name leaves the
 * line out, so the two sides need not agree on how a voice's lines divide.
 */
function placeNames(places: readonly Place[], retimed: Retimed): (place: Place) => string {
  const group = (where: Place, voice: string) =>
    JSON.stringify([where.part, where.measure, voice, where.line])
  const times = new Map<string, number[]>()
  for (const where of places) {
    const voice = retimed(where.part, where.measure, where.voice)
    if (voice === undefined) continue
    const key = group(where, voice)
    times.set(key, [...(times.get(key) ?? []), rounded(where.at)])
  }
  for (const [key, at] of times)
    times.set(
      key,
      [...new Set(at)].sort((a, b) => a - b),
    )

  return (where) => {
    const voice = retimed(where.part, where.measure, where.voice)
    if (voice === undefined) return place(where.part, where.measure, where.at)
    const order = (times.get(group(where, voice)) ?? []).indexOf(rounded(where.at)) + 1
    return (
      `part ${String(where.part + 1)} measure ${String(where.measure + 1)} ` +
      `voice ${voice} at #${String(order)}`
    )
  }
}

function samePlace(one: Place, other: Place): boolean {
  return (
    one.part === other.part &&
    one.measure === other.measure &&
    one.voice === other.voice &&
    one.line === other.line &&
    rounded(one.at) === rounded(other.at)
  )
}

/** The same walk as collectStarts, handing back each event and where it is. */
function placeEvents(
  items: readonly MNXSequenceItem[],
  at: number,
  scale: number,
  found: (item: PlacedEvent['item'], at: number, grace: boolean) => void,
): number {
  for (const item of items) {
    if ('type' in item && item.type === 'tuplet') {
      const outer = writtenLength(item.outer.duration) * item.outer.multiple
      const inner = writtenLength(item.inner.duration) * item.inner.multiple
      placeEvents(item.content, at, (scale * outer) / inner, found)
      at += outer * scale
      continue
    }
    // The notes of a two-note tremolo begin one outer unit apart.
    if ('type' in item && item.type === 'tremolo') {
      const unit = writtenLength(item.outer.duration) * scale
      item.content.forEach((inner, index) => {
        found(inner, at + index * unit, false)
      })
      at += unit * item.outer.multiple
      continue
    }
    // Grace notes take none of the time of the event they ornament, so every
    // note of a group begins where that event does.
    if ('type' in item && item.type === 'grace') {
      for (const inner of item.content) found(inner, at, true)
      continue
    }
    if ('type' in item && item.type === 'space') {
      at += (item.duration[0] / item.duration[1]) * scale
      continue
    }
    found(item, at, false)
    at += writtenLength(item.duration) * scale
  }
  return at
}

/**
 * The written length of a <note>, in whole notes: its <type> with its dots,
 * scaled by any <time-modification>. Undefined where the note states no
 * <type>.
 *
 * A source can write a <duration> that differs from the written value. The
 * converter keeps the written value and reports the difference, so a place
 * read from the source must use the written value too.
 */
function drawnLength(note: XmlElement): number | undefined {
  const type = note.children.find((c) => c.name === 'type')?.rawText.trim()
  const base = type === undefined ? undefined : BASE_LENGTHS[type]
  if (base === undefined) return undefined

  const dots = note.children.filter((c) => c.name === 'dot').length
  const modification = note.children.find((c) => c.name === 'time-modification')
  const stated = (name: string): number => {
    const text = modification?.children.find((c) => c.name === name)?.rawText.trim()
    return text === undefined || text === '' ? 1 : Number(text)
  }
  const actual = stated('actual-notes')
  return (base * (2 - 2 ** -dots) * stated('normal-notes')) / (actual === 0 ? 1 : actual)
}

/**
 * Every <text> of a lyric, joined by what the source put between them. Two
 * syllables sung on one note are written as two <text>s. Trimmed at the ends,
 * with any line break inside dropped, as the reader joins them: whitespace
 * around a syllable and a line break from a pretty-printer are layout. A
 * no-break space is not layout and stays.
 *
 * The pattern is a copy of the reader's, not an import, so the corpus run fails
 * when one changes without the other.
 */
function sungText(lyric: XmlElement): string {
  return lyric.children
    .filter((c) => c.name === 'text' || c.name === 'elision')
    .map((c) => c.rawText)
    .join('')
    .replace(/[ \t\r\n]*[\r\n][ \t\r\n]*/g, '')
    .trim()
}

/**
 * The lyrics the chord of a note states for a verse line, the first text among
 * them, and whether a lyric with that text starts a melisma line. A note that
 * is in no chord is read as a chord of one.
 */
function chordLyrics(
  measure: XmlElement,
  note: XmlElement,
  line: string,
): { lyrics: XmlElement[]; text: string | undefined; draws: boolean } {
  const notes = measure.children.filter((c) => c.name === 'note')
  const joins = (one: XmlElement | undefined) =>
    one?.children.some((c) => c.name === 'chord') === true
  let from = notes.indexOf(note)
  while (from > 0 && joins(notes[from])) from -= 1
  let to = from + 1
  while (joins(notes[to])) to += 1
  const lyrics = notes
    .slice(from, to)
    .flatMap((one) => one.children)
    .filter((c) => c.name === 'lyric' && String(c.attributes.number ?? '1') === line)
  const text = lyrics.map(sungText).find((one) => one !== '')
  const draws = lyrics.some(
    (lyric) =>
      sungText(lyric) === text &&
      lyric.children.some((c) => c.name === 'extend' && c.attributes.type !== 'stop'),
  )
  return { lyrics, text, draws }
}

/**
 * Every lyric syllable in the source, as the place it is sung, the verse
 * line it belongs to and its text. Follows the cursor as sourceSlurSpans and
 * sourceMeasureLengths do, by each <duration>. A note is placed after the
 * written value of the one before it in its line of the voice, plus any time
 * the cursor passed over since that one ended. A voice can write more than
 * one line. A note goes in the line the voice wrote last while that line has
 * ended, else in the first line that has, else in a new line. A grace note
 * goes in the line the voice wrote last, and moves with the note after it
 * where that note takes another line.
 *
 * A syllable stating <extend> other than a stop draws a melisma line. The
 * line runs to the last later note of its voice whose lyric for that verse is
 * only an <extend>, before the next syllable of the verse, and a stop ends
 * it. In a chord whose syllable starts a line, only a stop reaches the line
 * before the chord, whichever note comes first. The place it runs to follows the syllable, where the source states
 * one.
 *
 * A place in a voice the converter retimes is named by its order, as
 * placeNames gives it.
 */
export function sourceLyricPlaces(root: XmlElement, retimed = NOTHING_RETIMED): string[] {
  // Each syllable: where it is sung, and its line and text.
  const found: { at: Place; sung: string }[] = []
  // Where each melisma line found runs to, by the index of its syllable.
  const ends = new Map<number, Place>()
  // Where each event other than a grace note begins.
  const events: Place[] = []

  root.children
    .filter((c) => c.name === 'part')
    .forEach((part, partIndex) => {
      let divisions = 1
      let voice = ''
      // The syllable of each melisma line still open, by voice and verse.
      const open = new Map<string, number>()

      part.children
        .filter((c) => c.name === 'measure')
        .forEach((measure, measureIndex) => {
          let position = 0
          // Each line of each voice: where the cursor stood when its last
          // note ended, and where that note ends in the line's written values.
          const sequences = new Map<
            string,
            { lines: { end: number; drawn: number }[]; active: number }
          >()
          let sequence = { end: 0, drawn: 0 }
          // By voice, the grace notes not yet followed by a note: where they
          // stand, the syllables they sing and the melisma lines they end.
          const waiting = new Map<
            string,
            { position: number; at: Place; syllables: number[]; ended: number[] }
          >()
          let graceEvent: { syllables: number[]; ended: number[] } | undefined
          // A chord is one event: its notes sound where its first one does,
          // and sing one text per line between them.
          let at: Place = { part: partIndex, measure: measureIndex, voice: '', line: 0, at: 0 }
          // `notes` are the notes that sing it, and `before` the line open
          // in the verse before it.
          let sung = new Map<string, { notes: Set<XmlElement>; before: number | undefined }>()

          for (const item of measure.children) {
            const durationOf = () =>
              Number(item.children.find((c) => c.name === 'duration')?.rawText.trim() ?? '0') /
              (divisions * 4)

            if (item.name === 'attributes') {
              const stated = item.children.find((c) => c.name === 'divisions')?.rawText.trim()
              if (stated) divisions = Number(stated)
              continue
            }
            if (item.name === 'backup') {
              position -= durationOf()
              continue
            }
            if (item.name === 'forward') {
              position += durationOf()
              continue
            }
            if (item.name !== 'note') continue

            const isChord = item.children.some((c) => c.name === 'chord')
            const isGrace = item.children.some((c) => c.name === 'grace')
            // A chord note sings in the voice of the note it joins.
            if (!isChord) {
              voice = item.children.find((c) => c.name === 'voice')?.rawText.trim() ?? ''
              // A <backup> past the measure start writes at the start.
              position = Math.max(position, 0)
              // The line the voice wrote last while it is free, then the
              // first free one, as the reader takes them. A grace note takes
              // the line the voice wrote last.
              const voiceLines = sequences.get(voice) ?? { lines: [], active: 0 }
              sequences.set(voice, voiceLines)
              const { lines, active } = voiceLines
              const free = (line: { end: number }) => position > line.end - 1e-9
              const taken = lines[active] && free(lines[active]) ? active : lines.findIndex(free)
              if (lines.length === 0 || (!isGrace && taken === -1)) {
                lines.push({ end: 0, drawn: 0 })
              }
              if (!isGrace) voiceLines.active = taken === -1 ? lines.length - 1 : taken
              sequence = lines[voiceLines.active] as { end: number; drawn: number }
              const gap = Math.max(position - sequence.end, 0)
              at = {
                part: partIndex,
                measure: measureIndex,
                voice,
                line: voiceLines.active,
                at: sequence.drawn + gap,
              }
              sung = new Map()

              // Grace notes waiting where the cursor stands move with the
              // note that follows them into the line it takes.
              const held = waiting.get(voice)
              const stays = held && Math.abs(held.position - position) < 1e-9
              if (isGrace) {
                if (!stays) waiting.set(voice, { position, at, syllables: [], ended: [] })
              } else {
                if (stays && !samePlace(held.at, at)) {
                  for (const index of held.syllables) {
                    const syllable = found[index]
                    if (syllable) syllable.at = at
                  }
                  for (const index of held.ended) {
                    const end = ends.get(index)
                    if (end && samePlace(end, held.at)) ends.set(index, at)
                  }
                }
                waiting.delete(voice)
              }
              graceEvent = isGrace ? waiting.get(voice) : undefined
              if (!isGrace) events.push(at)
            }

            // One text per line per event, because MNX states one lyric per
            // line on an event. A source can write the same <lyric
            // number="1"> twice on one note or chord, and the first is the
            // one sung. differingLyricLines reports it where the two texts
            // differ. A copy with the same text can still start the line.
            for (const lyric of item.children.filter((c) => c.name === 'lyric')) {
              const line = String(lyric.attributes.number ?? '1')
              const extend = lyric.children.find((c) => c.name === 'extend')
              const stops = extend?.attributes.type === 'stop'
              const text = sungText(lyric)
              const key = JSON.stringify([voice, line])
              const first = sung.get(line)
              if (text === '') {
                // An <extend> on another note of the chord than the one that
                // sings the syllable reaches the line open before it.
                const syllable = first && !first.notes.has(item) ? first.before : open.get(key)
                // An <extend> continuing a line its own event starts restates
                // the start, unless its own note sings the syllable after it.
                const chordSings = chordLyrics(measure, item, line)
                const after = item.children.slice(item.children.indexOf(lyric) + 1)
                const ahead = after.some(
                  (c) => chordSings.lyrics.includes(c) && sungText(c) === chordSings.text,
                )
                const restates = !stops && chordSings.draws && (first?.notes.has(item) || !ahead)
                if (extend && syllable !== undefined && !restates) {
                  ends.set(syllable, at)
                  graceEvent?.ended.push(syllable)
                  if (stops && open.get(key) === syllable) open.delete(key)
                }
                continue
              }
              if (first) {
                first.notes.add(item)
                continue
              }
              const { draws } = chordLyrics(measure, item, line)
              sung.set(line, {
                notes: new Set([item]),
                before: open.get(key),
              })
              open.delete(key)
              if (draws) open.set(key, found.length)
              graceEvent?.syllables.push(found.length)
              found.push({ at, sung: `line ${line}: ${text}${draws ? ' with a line' : ''}` })
            }

            if (!isChord && !isGrace) {
              const drawn = drawnLength(item)
              const lasts = item.children.some((c) => c.name === 'duration')
                ? durationOf()
                : (drawn ?? 0)
              sequence.drawn += position - sequence.end + (drawn ?? lasts)
              position += lasts
              sequence.end = position
            }
          }
        })
    })
  const named = placeNames([...events, ...found.map(({ at }) => at), ...ends.values()], retimed)
  return found.map(({ at, sung }, index) => {
    const end = ends.get(index)
    return `${named(at)} ${sung}${end === undefined ? '' : ` to ${named(end)}`}`
  })
}

/**
 * Every lyric syllable in the converted document, as the place it is sung,
 * the verse line it belongs to and its text, and the place its melisma line
 * runs to.
 *
 * Placed, not grouped by sequence: a voice written as two lines laid over
 * each other is two sequences in MNX and one voice in the source. Both sides
 * can read the place without agreeing on how the lines divide, and a
 * syllable moved to another note shows. A place in a voice the converter
 * retimes is named by its order, as placeNames gives it.
 */
export function lyricPlaces(document: MNXDocument, retimed = NOTHING_RETIMED): string[] {
  const placed = placedEvents(document)
  const byId = new Map<string, Place>()
  for (const { item, place: at } of placed) {
    if (item.id !== undefined) byId.set(item.id, at)
  }

  const sung = placed.flatMap(({ item, place: at }) =>
    Object.entries(item.lyrics?.lines ?? {}).map(([line, verse]) => {
      const target = verse.extender?.target
      return { at, line, verse, target, end: target === undefined ? undefined : byId.get(target) }
    }),
  )
  const named = placeNames(
    [
      ...placed.filter(({ grace }) => !grace).map(({ place: at }) => at),
      ...sung.flatMap(({ at, end }) => (end ? [at, end] : [at])),
    ],
    retimed,
  )

  return sung.map(({ at, line, verse, target, end }) => {
    const drawn = verse.extender
      ? ` with a line${target === undefined ? '' : ` to ${end ? named(end) : target}`}`
      : ''
    return `${named(at)} line ${line}: ${verse.text}${drawn}`
  })
}

/**
 * Every slur in the converted document, as the two places it joins. The
 * event a slur starts on has no id unless something points at it, so each
 * end is named by its place, not by id.
 */
export function slurSpans(document: MNXDocument): Set<string> {
  const placed = placedEvents(document)
  const byId = new Map<string, string>()
  for (const { item, place: at } of placed) {
    if (item.id !== undefined) byId.set(item.id, place(at.part, at.measure, at.at))
  }

  const spans = new Set<string>()
  for (const { item, place: at } of placed) {
    const from = place(at.part, at.measure, at.at)
    for (const slur of item.slurs ?? []) {
      const to = byId.get(slur.target)
      if (to !== undefined) spans.add(`${from} -> ${to}`)
    }
  }
  return spans
}

interface SourceSlurEnd {
  kind: string
  at: string
  measure: number
  voice: string
  number: string
}

/**
 * Whether a voice's ends of one slur number, within one measure, leave an
 * end over: an unclosed start, an orphan stop, or one of each.
 */
function measureResidue(ends: readonly SourceSlurEnd[]): 'unclosed' | 'orphan' | 'both' | 'none' {
  let open = 0
  let orphaned = false
  for (const end of ends) {
    if (end.kind === 'start') {
      open += 1
      continue
    }
    if (open === 0) orphaned = true
    else open -= 1
  }
  if (orphaned && open > 0) return 'both'
  if (orphaned) return 'orphan'
  if (open > 0) return 'unclosed'
  return 'none'
}

/** The pairs a voice's own, balanced ends of one number join, read alone. */
function ownPairs(ends: readonly SourceSlurEnd[]): { start: SourceSlurEnd; stop: SourceSlurEnd }[] {
  const pairs: { start: SourceSlurEnd; stop: SourceSlurEnd }[] = []
  let open: SourceSlurEnd | undefined
  for (const end of ends) {
    if (end.kind === 'start') {
      open = end
      continue
    }
    if (open) pairs.push({ start: open, stop: end })
    open = undefined
  }
  return pairs
}

/**
 * The voice-and-number streams to leave out even though they balance and
 * never nest. Two cross-voice slurs that reuse this voice's number can leave
 * it with one start and one stop of its own, which reading alone cannot tell
 * apart from a slur it states. A stream is left out when other voices hold
 * both of these for the same number:
 *
 *   - an orphan stop at the measure of this pair's start or the one after
 *   - an unclosed start at the measure of this pair's stop or the one before
 *
 * Both sides are required, because a voice's own slur often runs past an
 * unrelated stray end in another voice.
 */
function crossesVoicesInAMeasure(ends: readonly SourceSlurEnd[]): ReadonlySet<string> {
  const byNumber = new Map<string, SourceSlurEnd[]>()
  for (const end of ends) {
    byNumber.set(end.number, [...(byNumber.get(end.number) ?? []), end])
  }

  const crossing = new Set<string>()
  for (const [number, numberEnds] of byNumber) {
    const byVoice = new Map<string, SourceSlurEnd[]>()
    for (const end of numberEnds) {
      byVoice.set(end.voice, [...(byVoice.get(end.voice) ?? []), end])
    }

    const residueAt = new Map<string, Map<number, 'unclosed' | 'orphan' | 'both'>>()
    for (const [voice, voiceEnds] of byVoice) {
      const byMeasure = new Map<number, SourceSlurEnd[]>()
      for (const end of voiceEnds) {
        byMeasure.set(end.measure, [...(byMeasure.get(end.measure) ?? []), end])
      }
      const perMeasure = new Map<number, 'unclosed' | 'orphan' | 'both'>()
      for (const [measure, atMeasure] of byMeasure) {
        const residue = measureResidue(atMeasure)
        if (residue !== 'none') perMeasure.set(measure, residue)
      }
      residueAt.set(voice, perMeasure)
    }

    const nearbyResidue = (
      exceptVoice: string,
      measures: readonly number[],
      kinds: readonly ('unclosed' | 'orphan' | 'both')[],
    ): boolean =>
      [...residueAt.entries()].some(
        ([voice, perMeasure]) =>
          voice !== exceptVoice &&
          measures.some((measure) => {
            const found = perMeasure.get(measure)
            return found !== undefined && kinds.includes(found)
          }),
      )

    for (const [voice, voiceEnds] of byVoice) {
      const own = ownPairs(voiceEnds)
      // Read alone, a voice's ends account for each other only where the
      // pairing is unambiguous: see the doc comment on sourceSlurSpans.
      if (own.length * 2 !== voiceEnds.length) continue
      for (const pair of own) {
        const confirmedAtStart = nearbyResidue(
          voice,
          [pair.start.measure, pair.start.measure + 1],
          ['orphan', 'both'],
        )
        const confirmedAtStop = nearbyResidue(
          voice,
          [pair.stop.measure, pair.stop.measure - 1],
          ['unclosed', 'both'],
        )
        if (confirmedAtStart && confirmedAtStop) crossing.add(`${voice}|${number}`)
      }
    }
  }
  return crossing
}

/**
 * The slurs the source states without doubt, as the two places each joins.
 *
 * MusicXML writes a measure one voice at a time, so within a voice the
 * document order is usually the time order. A slur in one voice can be
 * paired by reading alone only where its ends of that number balance and it
 * never holds two open at once. A voice whose ends do not balance has slurs
 * that run to another voice, and one that nests them is ambiguous. Both are
 * left out.
 *
 * A measure where a voice sounds two lines at once is left out too. There
 * the second line is written after the first and sounds with it, so a start
 * and a stop written in sequence may be in different lines.
 *
 * A slur on a chord member is left out, because it can restate the chord's
 * own. So is a slur with an end in a voice the converter does not place by
 * the source's durations, in that measure.
 */
export function sourceSlurSpans(root: XmlElement, misplaced: MisplacedVoices): Set<string> {
  const spans = new Set<string>()

  root.children
    .filter((c) => c.name === 'part')
    .forEach((part, partIndex) => {
      // Every slur end of the part, per voice and slur number, in document
      // order.
      const streams = new Map<string, SourceSlurEnd[]>()
      // The voice-and-measure pairs where a voice sounds two lines at once,
      // whose slurs cannot be paired by reading alone.
      const laidOver = new Set<string>()
      let divisions = 1

      part.children
        .filter((c) => c.name === 'measure')
        .forEach((measure, measureIndex) => {
          let position = 0
          let voiceInForce = ''
          // How far each voice has sounded in this measure. A voice that
          // writes a note before its own end sounds two lines at once.
          const reached = new Map<string, number>()

          for (const item of measure.children) {
            const durationOf = () =>
              Number(item.children.find((c) => c.name === 'duration')?.rawText.trim() ?? '0') /
              (divisions * 4)

            if (item.name === 'attributes') {
              const stated = item.children.find((c) => c.name === 'divisions')?.rawText.trim()
              if (stated) divisions = Number(stated)
              continue
            }
            if (item.name === 'backup') {
              position -= durationOf()
              continue
            }
            if (item.name === 'forward') {
              position += durationOf()
              continue
            }
            if (item.name !== 'note') continue

            const isChord = item.children.some((c) => c.name === 'chord')
            const isGrace = item.children.some((c) => c.name === 'grace')
            const stated = item.children.find((c) => c.name === 'voice')?.rawText.trim() ?? ''
            const voice = stated === '' && isChord ? voiceInForce : stated
            if (!isChord) voiceInForce = voice

            if (!isChord && !isGrace) {
              const end = reached.get(voice)
              if (end !== undefined && position < end - SETTLED)
                laidOver.add(`${voice}|${String(measureIndex)}`)
              reached.set(voice, Math.max(end ?? 0, position + durationOf()))
            }

            if (!isChord) {
              const here = place(partIndex, measureIndex, position)
              for (const notations of item.children.filter((c) => c.name === 'notations')) {
                for (const slur of notations.children.filter((c) => c.name === 'slur')) {
                  const kind = slur.attributes.type ?? ''
                  if (kind !== 'start' && kind !== 'stop') continue
                  const number = slur.attributes.number ?? '1'
                  const key = `${voice}|${number}`
                  streams.set(key, [
                    ...(streams.get(key) ?? []),
                    { kind, at: here, measure: measureIndex, voice, number },
                  ])
                }
              }
            }
            if (!isChord && !isGrace) position += durationOf()
          }
        })

      // A stream can balance by coincidence (see crossesVoicesInAMeasure).
      // Such a stream is left out, as is one that does not balance.
      const crossing = crossesVoicesInAMeasure([...streams.values()].flat())

      for (const [key, ends] of streams) {
        if (crossing.has(key)) continue
        if (ends.some((end) => laidOver.has(`${end.voice}|${String(end.measure)}`))) continue
        const open: SourceSlurEnd[] = []
        const paired: [SourceSlurEnd, SourceSlurEnd][] = []
        let plain = true
        for (const end of ends) {
          if (end.kind === 'start') {
            open.push(end)
            if (open.length > 1) {
              plain = false
              break
            }
            continue
          }
          const from = open.pop()
          if (from === undefined) {
            plain = false
            break
          }
          paired.push([from, end])
        }
        if (!plain || open.length > 0) continue
        for (const [from, to] of paired) {
          const placed = (end: SourceSlurEnd) =>
            !misplaced.source(partIndex, end.measure, end.voice)
          if (placed(from) && placed(to)) spans.add(`${from.at} -> ${to.at}`)
        }
      }
    })
  return spans
}

/**
 * What a layout hides. A layout can state less than the part list and stay
 * legal MNX: a staff with no label or labelRef hides its part's name, and a
 * multi-staff part written as bare sibling staves loses its grand staff.
 * A part the layout never names is not drawn at all. This checks that the
 * layout draws every part, that every drawn part name is reachable from it,
 * and that every multi-staff part it draws is in exactly one braced group of
 * its own staves.
 */
export function layoutLosses(
  converted: MNXDocument,
  hidden: ReadonlySet<string> = new Set(),
): string[] {
  // The later parts of a performer are drawn on the staves of the first.
  const document = asWritten(converted)
  const layouts = document.layouts ?? []

  // A multi-staff part needs a layout to state its grand staff. Without this,
  // the checks below would pass on a document with no layouts.
  if (layouts.length === 0) {
    return document.parts
      .filter((part) => (part.staves ?? 1) > 1)
      .map((part, index) => `part ${part.id ?? String(index + 1)}: multi-staff with no layout`)
  }

  const staves = new Map<string, number>()
  const namesDrawn = new Set<string>()
  for (const part of document.parts) {
    if (part.id === undefined) continue
    staves.set(part.id, part.staves ?? 1)
    if (part.name !== undefined || part.shortName !== undefined) namesDrawn.add(part.id)
  }

  // A braced group states one part's grand staff when it holds that part's
  // staves, first to last, and nothing else. The barlines must be stated as
  // connected too: the schema declares no default, so a group with no
  // barlineStyle leaves the barlines split.
  const bracesWhole = (group: MNXStaffGroup, part: string): boolean =>
    group.symbol === 'brace' &&
    (group.barlineStyle === 'instrument' || group.barlineStyle === 'unified') &&
    group.content.length === (staves.get(part) ?? 0) &&
    group.content.every(
      (item, index) =>
        item.type === 'staff' &&
        item.sources.length === 1 &&
        item.sources[0]?.part === part &&
        item.sources[0].staff === index + 1,
    )

  const drawn = new Set<string>()
  const named = new Set<string>()
  const braced = new Map<string, number>()

  const walk = (items: readonly (MNXStaffGroup | MNXLayoutStaff)[], labelled: boolean): void => {
    for (const item of items) {
      if (item.type === 'group') {
        const first = item.content[0]
        const part = first?.type === 'staff' ? first.sources[0]?.part : undefined
        if (part !== undefined && bracesWhole(item, part)) {
          braced.set(part, (braced.get(part) ?? 0) + 1)
        }
        // A group label reference with no target names no part.
        if (item.labelRef?.target !== undefined) named.add(item.labelRef.target)
        walk(item.content, labelled || item.label !== undefined)
        continue
      }
      // A label reference with no target names the staff's first source.
      if (item.labelRef !== undefined) {
        const target = item.labelRef.target ?? item.sources[0]?.part
        if (target !== undefined) named.add(target)
      }
      for (const source of item.sources) {
        drawn.add(source.part)
        if (source.labelRef !== undefined) named.add(source.labelRef.target ?? source.part)
        if (labelled || item.label !== undefined || source.label !== undefined) {
          named.add(source.part)
        }
      }
    }
  }
  // A system that hides a staff names a layout of its own, which drawnStaves
  // compares.
  const main = layouts.find(({ id }) => id === document.scores?.[0]?.layout) ?? layouts[0]
  walk(main?.content ?? [], false)

  const losses: string[] = []
  const reached = new Set<string>()
  document.parts.forEach((part, index) => {
    if (part.id !== undefined && hidden.has(part.id)) return
    if (part.id !== undefined && drawn.has(part.id) && !reached.has(part.id)) {
      reached.add(part.id)
      return
    }
    // A part sharing an earlier part's id is named by its position.
    const name = part.id === undefined || reached.has(part.id) ? String(index + 1) : part.id
    losses.push(`part ${name}: not in the layout`)
  })
  for (const part of [...drawn].sort()) {
    if (namesDrawn.has(part) && !named.has(part)) {
      losses.push(`part ${part}: name unreachable from the layout`)
    }
    const count = staves.get(part) ?? 1
    if (count > 1 && (braced.get(part) ?? 0) !== 1) {
      losses.push(`part ${part}: ${String(count)} staves without one braced group of their own`)
    }
  }
  return losses
}

/**
 * The staves each system draws, by the source and by the output, as one line
 * for each system, such as "m5: P1/1 P2/1". A staff is hidden from a
 * <staff-details print-object="no"> to the next that shows it, and left out of a
 * system hidden from its first note to its last.
 */
export function drawnStaves(
  root: XmlElement,
  converted: MNXDocument,
): { source: string[]; output: string[]; hiddenThroughout: Set<string> } {
  const document = asWritten(converted)
  const count = document.global.measures.length
  const split = new Set((converted.performers ?? []).map(({ parts }) => parts[0]))
  const sourceParts = root.children.filter((one) => one.name === 'part')
  const measuresOf = sourceParts.map((part) => part.children.filter((m) => m.name === 'measure'))
  const starts = Array.from({ length: count }, (_, index) => index).filter(
    (index) =>
      index === 0 ||
      measuresOf.some((measures) =>
        measures[index]?.children.some(
          (one) =>
            one.name === 'print' &&
            (one.attributes['new-system'] === 'yes' || one.attributes['new-page'] === 'yes'),
        ),
      ),
  )

  // Whether each staff is hidden at each of its notes, or once in a measure
  // that has none, keyed by "part/staff".
  const hiddenAt = new Map<string, boolean[]>()
  const all: string[] = []
  document.parts.forEach((part, index) => {
    for (let staff = 1; staff <= (part.staves ?? 1); staff += 1) {
      const name = `${part.id ?? String(index + 1)}/${String(staff)}`
      all.push(name)
      let hidden = false
      hiddenAt.set(
        name,
        (measuresOf[index] ?? []).map((measure) => {
          const seen: boolean[] = []
          for (const one of measure.children) {
            if (one.name === 'note' || one.name === 'forward') seen.push(hidden)
            if (one.name !== 'attributes') continue
            for (const details of one.children) {
              const drawn = details.attributes['print-object']
              if (details.name !== 'staff-details' || drawn === undefined) continue
              if (Number(details.attributes['number'] ?? 1) === staff) hidden = drawn === 'no'
            }
          }
          if (seen.length === 0) seen.push(hidden)
          return !split.has(part.id ?? '') && seen.every(Boolean)
        }),
      )
    }
  })
  const source = starts.map((start, index) => {
    const end = starts[index + 1] ?? count
    const drawn = all.filter((name) => !hiddenAt.get(name)?.slice(start, end).every(Boolean))
    return `m${String(start + 1)}: ${(drawn.length > 0 ? drawn : all).join(' ')}`
  })

  const layouts = new Map(document.layouts?.map(({ id, content }) => [id, content]))
  const named = new Map(document.global.measures.map(({ id }, index) => [id, index + 1]))
  const [score] = document.scores ?? []
  const stavesOf = (layout: string | undefined): string => {
    const content = layouts.get(layout)
    if (content === undefined) return all.join(' ')
    const drawn = new Set<string>()
    const walk = (items: readonly (MNXStaffGroup | MNXLayoutStaff)[]): void => {
      for (const item of items) {
        if (item.type === 'group') walk(item.content)
        else for (const { part, staff } of item.sources) drawn.add(`${part}/${String(staff ?? 1)}`)
      }
    }
    walk(content)
    return all.filter((name) => drawn.has(name)).join(' ')
  }
  const systems = (score?.pages ?? []).flatMap((page) => page.systems)
  const output =
    systems.length === 0
      ? [`m1: ${stavesOf(score?.layout)}`]
      : systems.map(
          ({ measure, layout }) =>
            `m${String(named.get(measure))}: ${stavesOf(layout ?? score?.layout)}`,
        )
  const hiddenThroughout = new Set(
    document.parts.flatMap(({ id, staves }) =>
      id !== undefined &&
      systems.length === 0 &&
      Array.from({ length: staves ?? 1 }, (_, at) => `${id}/${String(at + 1)}`).every(
        (name) => !(source[0] ?? '').slice(source[0]?.indexOf(' ')).split(' ').includes(name),
      )
        ? [id]
        : [],
    ),
  )
  return { source, output, hiddenThroughout }
}

/**
 * Every place the source states one lyric line twice on one note or chord
 * with different texts. MNX states one lyric per line per event, so only one of
 * the two reaches the output. Two with the same text lose nothing.
 *
 * Compared on the words and the syllabic, which are all MNX states for a
 * verse on an event, so this and the reader call the same pairs a loss.
 */
export function differingLyricLines(root: XmlElement): string[] {
  const found: string[] = []
  for (const part of root.children.filter((c) => c.name === 'part')) {
    for (const measure of part.children.filter((c) => c.name === 'measure')) {
      // A chord is one event, so its notes share one lyric per line.
      let perLine = new Map<string, string>()
      for (const note of measure.children.filter((c) => c.name === 'note')) {
        if (!note.children.some((c) => c.name === 'chord')) perLine = new Map()
        for (const lyric of note.children.filter((c) => c.name === 'lyric')) {
          const line = lyric.attributes.number ?? '1'
          const pieces = lyric.children.filter((c) => c.name === 'text' || c.name === 'elision')
          // A lyric with no <text> states no verse: one with only an <extend>
          // continues a melisma under a later note.
          if (!pieces.some((c) => c.name === 'text')) continue
          // Every piece, joined and trimmed as the reader joins them, so a
          // verse elided across two <text>s is compared whole. A syllabic of
          // "single" and no syllabic both mean a syllable on its own.
          const written = pieces
            .map((c) => c.rawText)
            .join('')
            .trim()
          // A syllable of only whitespace draws nothing, so the reader states
          // no verse for it.
          if (written === '') continue
          const spelling = lyric.children.find((c) => c.name === 'syllabic')?.rawText.trim() ?? ''
          const verse = `${written}/${spelling === 'single' ? '' : spelling}`
          const seen = perLine.get(line)
          if (seen !== undefined && seen !== verse) {
            found.push(
              `part ${part.attributes.id ?? ''} measure ${measure.attributes.number ?? ''} ` +
                `line ${line}: "${seen}" against "${verse}"`,
            )
          }
          perLine.set(line, verse)
        }
      }
    }
  }
  return found
}

/**
 * Where a sequence states a rest filling its measure and still holds
 * content, as "part 1 measure 3 voice 1". MNX states such a rest on the
 * sequence and requires its content to be empty. The schema does not check
 * this.
 */
export function crowdedMeasureRests(document: MNXDocument): string[] {
  const found: string[] = []
  for (const [partIndex, part] of document.parts.entries()) {
    for (const [measureIndex, measure] of part.measures.entries()) {
      for (const sequence of measure.sequences) {
        if (!sequence.fullMeasure || sequence.content.length === 0) continue
        found.push(
          `part ${String(partIndex + 1)} measure ${String(measureIndex + 1)} ` +
            `voice ${sequence.voice ?? '(unnamed)'}`,
        )
      }
    }
  }
  return found
}

/**
 * Every key of the document that is present and set to undefined, named by
 * its path. MNX reads an absent key and one set to undefined as different
 * things: an absent bracket leaves the renderer to decide. The writer builds
 * optional keys conditionally. Neither the compiler nor toEqual catches a key
 * set to undefined, and JSON.stringify drops it, so the emitted text is the
 * same and the object a consumer reads is not.
 */
export function undefinedKeys(value: unknown, path = 'mnx'): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => undefinedKeys(item, `${path}[${String(index)}]`))
  }
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, held]) =>
    held === undefined ? [`${path}.${key}`] : undefinedKeys(held, `${path}.${key}`),
  )
}

/**
 * Every loss naming an element the source does not hold at the line it
 * reports, or an attribute no element of that name carries. A report may
 * point at the element, at a child it read, or at the element holding it, so
 * the element starting on that line, its ancestors and its descendants all
 * count. missing:divisions names what the source leaves out, so it is not
 * held to the source.
 */
export function unsourcedLosses(
  root: XmlElement,
  warnings: readonly ConversionWarning[],
): string[] {
  const attributes = new Map<string, Set<string>>()
  const lines = new Set<string>()
  // Returns the names at and below the element, so each line records the
  // elements that hold it and the ones it holds.
  const walk = (element: XmlElement, around: readonly string[]): Set<string> => {
    const held = attributes.get(element.name) ?? new Set<string>()
    for (const name of Object.keys(element.attributes)) held.add(name)
    attributes.set(element.name, held)
    const within = [...around, element.name]
    const below = new Set([element.name])
    for (const child of element.children) for (const name of walk(child, within)) below.add(name)
    for (const name of [...within, ...below]) lines.add(`${name}:${String(element.line)}`)
    return below
  }
  walk(root, [])

  return warnings
    .filter((warning) => {
      if (warning.code === 'missing:divisions') return false
      if (warning.element === undefined) return warning.attribute !== undefined
      const { line } = warning.context
      if (line !== undefined && !lines.has(`${warning.element}:${String(line)}`)) return true
      const held = attributes.get(warning.element)
      return !held || (warning.attribute !== undefined && !held.has(warning.attribute))
    })
    .map((warning) => `${warning.code} ${warning.element ?? ''}@${warning.attribute ?? ''}`)
}
