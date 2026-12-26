// Reading a <direction>: the dynamics, tempo marks and other instructions
// that sit between the notes rather than on them.
//
// A <direction> holds one or more <direction-type>s and appears at wherever
// the cursor has reached in the measure. A dynamic and a text belong to the
// part's measure at that position; a metronome mark belongs to the score's measure,
// since a tempo is the whole score's. Much of what a direction can carry has
// no home in MNX, and is reported.

import type { DocumentPath } from '../errors.js'
import { addFractions, compareFractions } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { Coda, Dynamic, Fine, MeasureText, Ottava, Segno, TextChunk } from '../model/score.js'
import type { ReadJump, UndrawnSign } from './globalMeasures.js'
import { reportAt, writtenAt } from './collector.js'
import type { ReportContext, WarningCollector, WrittenAt } from './collector.js'
import type { WarningCode } from '../warnings.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, peekAttribute, peeking, text, trimmedText } from '../xml/tree.js'
import { readColor } from './color.js'
import { readAccords } from './stringTunings.js'
import { divisionsInForce, wholeNotesOf } from './divisions.js'
import { stated } from './element.js'
import type { ElementReader, Stated } from './element.js'
import { voiceNamed } from './noteStatement.js'
import type { PartCollector, PartMeasure } from './partCollector.js'
import { parseDecimal, parseExactDecimal, readIntegerInRange } from './numbers.js'
import type { GracedMark } from './graceMarks.js'
import type { HasGraceNotesAt } from './timeline.js'
import type { OpenHairpin, PlacedStop, WedgeStop } from './spanners.js'
import { placementOf } from './marks.js'
import { FARTHEST_OFFSET } from './measureMarks.js'
import type { PartPosition, SoundTempo, StatedTempo } from './measureMarks.js'
import type { PartState } from './state.js'
import { elementLoss } from './unrepresentable.js'
import { PendingWording, loneWording } from './wording.js'
import type { TextPlace, Wording } from './wording.js'
import { readDynamics } from './dynamics.js'
import { readMetronome } from './metronome.js'
import { readOctaveShift } from './octaveShifts.js'
import { readWedge } from './hairpins.js'
import { readSound, soundSigns } from './sounds.js'

/** What one <direction> was found to carry. */
export interface DirectionReading {
  /** The measure the dynamics, the texts and the tempos are drawn in. */
  measure: number
  dynamics: Dynamic[]
  texts: MeasureText[]
  tempos: StatedTempo[]
  segnos: Stated<Segno>[]
  codas: Stated<Coda>[]
  fines: Stated<Fine>[]
  jumps: Stated<ReadJump>[]
  /** Each <sound tempo> the direction states. */
  soundTempos: SoundTempo[]
  undrawn: Stated<UndrawnSign>[]
  /** The voice the direction names, where it states a text or a dynamic. */
  voice: NamedVoice | undefined
  /** The marks and the ends of spans that stand where the direction is written, and not at an offset from it. */
  atCursor: GracedMark[]
  /** The hairpin stops of the direction. */
  wedgeStops: WedgeStop[]
  /** The staff the direction is on, where the part has more than one. */
  staff: number | undefined
}

export function readDirection(
  element: ElementReader,
  position: Fraction,
  hasGraceNotesAt: HasGraceNotesAt,
  measure: number,
  state: PartState,
  warnings: WarningCollector,
  context: ReportContext,
  path: DocumentPath,
): DirectionReading {
  const offset = readOffset(element, { measure, position }, state, warnings, context)
  const at = offset.drawn.position
  // Where the music takes note of the direction. A jump, a sign it goes to and
  // a tuning belong to the measure they are written in, wherever they are drawn.
  const leaves = offset.drawn.measure !== measure
  const takesEffect = leaves ? position : at
  let staysPut = false

  const reading: DirectionReading = {
    measure: offset.drawn.measure,
    dynamics: [],
    texts: [],
    tempos: [],
    segnos: [],
    codas: [],
    fines: [],
    jumps: [],
    soundTempos: [],
    undrawn: [],
    voice: undefined,
    atCursor: [],
    wedgeStops: [],
    staff: undefined,
  }

  // A direction says which staff it belongs under. A tempo is the score's,
  // but MNX states the staff on a dynamic. Stated only where the part has more
  // than one staff in some measure: MNX counts the staves once for the part, and
  // reads a mark naming none as every staff's. Where the part has one staff here
  // and more elsewhere, the direction is on the first.
  const staffElement = element.child('staff')
  const named = staffElement ? readIntegerInRange(staffElement, path, 1, state.staves) : undefined
  const staff = state.severalStaves ? (named ?? (state.staves === 1 ? 1 : undefined)) : undefined

  // Which side of the staff the direction is drawn on. MNX states it on the
  // dynamic and the octave shift.
  const placement = placementOf(element.element)

  // MusicXML allows one <voice> on a direction. It names the voice of the
  // note the direction is drawn by, where MNX narrows a mark to one voice,
  // so DirectionVoices decides which marks keep it.
  const voiceElement = element.child('voice')
  const voice = voiceElement && stated(voiceNamed(voiceElement), voiceElement)
  // Whether the direction starts a hairpin or an octave shift, or words a
  // hairpin's stop, which takes the voice.
  let marksSpan = false
  const placeStop = (stop: PlacedStop): void => {
    if (placement === undefined) return
    stop.side = { placement, where: writtenAt(element.element, context, warnings) }
  }
  const starts: GracedMark[] = []
  const shiftStops: GracedMark[] = []

  const place: TextPlace = {
    position: at,
    staff,
    ...(placement !== undefined ? { placement } : {}),
    ...(voice !== undefined ? { voice: voice.value } : {}),
  }

  // Whether grace notes stand at the cursor and were written before this
  // direction. A span stopping there is drawn over them, so its end names the
  // last of them rather than the place they all share. An octave shift reads
  // its end from the cursor whatever an <offset> says, so it looks for them
  // either way. A hairpin is drawn where the offset puts it, and looks for
  // them only where that is the cursor: the source says nothing about
  // which grace note an offset falls beside, so none is named.
  const graceAtCursor = hasGraceNotesAt(position, staff)
  const staysAtCursor = !leaves && compareFractions(at, position) === 0
  const overGrace = staysAtCursor && graceAtCursor

  // The <words> and <symbol>s of one direction are drawn as one text, in
  // document order, and its <rehearsal> marks as another.
  const words: Stated<TextChunk>[] = []
  const rehearsals: Stated<TextChunk>[] = []
  const lone: { text: MeasureText; element: XmlElement }[] = []
  const written: XmlElement[] = []

  for (const directionType of element.blocks('direction-type')) {
    // The wording is held for the whole <direction-type>: MusicXML allows
    // the words and the mark they qualify in sibling <dynamics> blocks, and
    // "cresc." beside a <wedge> is the hairpin's own wording.
    const wording = new PendingWording()
    let lastMark: SuffixTarget | undefined
    for (const found of directionType.element.children) {
      // Each case accounts for the child it handles. A type read plainly is
      // swept with the other read children. A <dynamics> and a <metronome>
      // have a reader of their own, and the sweep reports what that reader
      // leaves unread. An unhandled type is reported whole below.
      switch (found.name) {
        case 'dynamics': {
          const marks = readDynamics(
            directionType.block(found),
            at,
            staff,
            placement,
            wording,
            warnings,
            context,
          )
          reading.dynamics.push(...marks)
          const last = marks[marks.length - 1]
          if (last) lastMark = { kind: 'mark', mark: last }
          break
        }
        case 'metronome':
          for (const tempo of readMetronome(directionType.block(found), at, warnings, context)) {
            reading.tempos.push({ value: tempo, element: found, context })
          }
          break
        case 'octave-shift': {
          // Read plainly, being an empty element.
          directionType.children('octave-shift')
          const shift = readOctaveShift(
            found,
            offset.drawn,
            { measure, position },
            graceAtCursor,
            staff,
            placement,
            voice?.value,
            state,
            warnings,
            context,
          )
          if (shift?.edge === 'start') {
            marksSpan = true
            starts.push(shift.shift)
          } else if (shift) {
            placeStop(shift.stop)
            shiftStops.push(shift.stop)
          }
          break
        }
        case 'wedge': {
          // Read plainly, being an empty element.
          directionType.children('wedge')
          const wedge = readWedge(
            found,
            offset.drawn,
            { measure, position },
            overGrace,
            state.marks.of(reading.measure).dynamics.length + reading.dynamics.length,
            staff,
            placement,
            state,
            warnings,
            context,
          )
          if (wedge?.edge === 'start') {
            marksSpan = true
            starts.push(wedge.hairpin)
            if (voice !== undefined) wedge.hairpin.voice = voice.value
            const prefix = wording.take()
            if (prefix !== undefined) wedge.hairpin.prefix = prefix.text
            lastMark = { kind: 'mark', mark: wedge.hairpin }
          } else if (wedge) {
            placeStop(wedge.stop)
            reading.wedgeStops.push(wedge.stop)
            // Wording at a closing edge trails the mark. Words pending at the
            // stop wait on it until the pairing names the hairpin. Wording
            // after the stop closes the same stop.
            const suffix = wording.take()
            if (suffix !== undefined) {
              marksSpan = true
              wedge.stop.wording = {
                text: suffix.text,
                place,
                where: writtenAt(suffix.element, context, warnings),
              }
            }
            lastMark = { kind: 'stop', stop: wedge.stop }
          }
          break
        }
        case 'scordatura': {
          // Read whole, because one report covers a tuning that is not converted.
          directionType.readWhole(found)
          const staff = named ?? state.tunings.tunedStaff
          const accords = readAccords(found, warnings, context)
          if (accords) {
            const place = warnings.reserve()
            const tuning = { kind: 'retuned', accords, element: found, place } as const
            state.tunings.add({ staff, position: takesEffect, tuning })
            staysPut = true
          }
          break
        }
        case 'words':
          readWords(directionType, found, words)
          written.push(found)
          break
        case 'symbol':
          readSymbol(directionType, found, words, warnings, context)
          written.push(found)
          break
        case 'rehearsal':
          readWords(directionType, found, rehearsals)
          written.push(found)
          if (peekAttribute(found, 'enclosure') === undefined && text(found).trim() !== '') {
            warnings.add(
              'unrepresentable:attribute',
              'A <rehearsal> states no enclosure, so it is drawn in a square, and MNX text ' +
                'states no enclosure. The mark is converted without its square.',
              context,
              found,
            )
          }
          break
        case 'segno':
          // Read plainly, being an empty element.
          directionType.children('segno')
          // A segno belongs to the score's measure, like a tempo, not to the
          // part it is written in.
          reading.segnos.push({
            value: readSign(found, takesEffect, warnings, context),
            element: found,
          })
          break
        case 'coda':
          // Read plainly, being an empty element.
          directionType.children('coda')
          // Belongs to the score's measure, like a segno.
          reading.codas.push({
            value: readSign(found, takesEffect, warnings, context),
            element: found,
          })
          break
        default: {
          if (found.name === 'other-direction' && readOtherDirection(directionType, found, words)) {
            written.push(found)
            break
          }
          // Accounted for by the warning below, which names the whole of it.
          directionType.skip(found.name)
          const loss = elementLoss(found.name)
          warnings.add(loss.code, `A <${found.name}> direction ${loss.ending}`, context, found)
        }
      }
    }

    // Wording left over closes the mark before it.
    const trailing = wording.take()
    if (trailing !== undefined) {
      const wording = {
        text: trailing.text,
        place,
        where: writtenAt(trailing.element, context, warnings),
      }
      if (closeWithWording(lastMark, wording)) {
        marksSpan = true
      } else {
        lone.push({ text: loneWording(wording, warnings), element: trailing.element })
        written.push(trailing.element)
      }
    }
  }

  // A segno, a coda and a tempo are drawn above the staff, and MNX states no
  // side for any of them, so only one placed below loses its side. A dynamic
  // beside it takes the placement and keeps it.
  const sideless = reading.segnos.length + reading.codas.length + reading.tempos.length
  if (placement === 'below' && sideless > 0) {
    warnings.add(
      'unrepresentable:attribute',
      'This <direction> places a segno, a coda or a tempo below the staff, and MNX ' +
        'states no side for any of them. The mark is converted without its placement.',
      context,
      element.element,
      'placement',
    )
  }

  // Read after the direction types, so that a <metronome> beside it has
  // already had its say about the tempo. Whether a <sound tempo> echoes a
  // mark waits for the end of the score, because the mark can be drawn by a
  // later <direction> at the same point, or by another part.
  for (const sound of element.blocks('sound')) {
    const soundReading = readSound(sound, takesEffect, state.instruments, warnings, context)
    if (soundReading.fine) reading.fines.push({ value: soundReading.fine, element: sound.element })
    reading.jumps.push(
      ...soundReading.jumps.map((jump) => ({ value: jump, element: sound.element })),
    )
    // Moved with the mark it can echo.
    if (soundReading.tempo) reading.soundTempos.push({ ...soundReading.tempo, position: at })
    reading.undrawn.push(...soundSigns(soundReading, sound.element))
  }

  staysPut ||= [reading.segnos, reading.codas, reading.fines, reading.jumps].some(
    ({ length }) => length > 0,
  )
  if (leaves && staysPut) {
    warnings.add(
      'unrepresentable:element',
      `An <offset> of ${offset.written} draws this mark in another measure than it takes effect ` +
        'in, and MNX states only where it takes effect. The mark stays in the measure it is ' +
        'written in.',
      context,
      offset.element,
    )
  }

  // Read after the <sound>, which says whether the words draw a jump or a
  // Fine. MNX draws those from what they are and states no wording for them.
  // A rehearsal mark names a place in the score, and is never that wording.
  const drawn = drawnWords(words)
  const texts = [drawnWords(rehearsals)]
  if (drawn && (reading.jumps.length > 0 || reading.fines.length > 0)) {
    // MNX states no color on a jump.
    if (reading.jumps.length === 0) {
      const color = sharedColor(words, warnings, context)
      if (color !== undefined) {
        reading.fines = reading.fines.map((fine) => ({ ...fine, value: { ...fine.value, color } }))
      }
    }
    warnings.add(
      'unrepresentable:jump-wording',
      `The words "${drawn.chunks.map((chunk) => (typeof chunk === 'string' ? chunk : chunk.glyph)).join('')}" draw the jump or Fine this direction states. ` +
        'MNX draws those itself and states no wording for them, so the words are not ' +
        'written as text.',
      context,
      drawn.element,
    )
    // The report of a segno, a coda or a tempo names this placement already.
    if (placement === 'below' && sideless === 0) {
      warnings.add(
        'unrepresentable:attribute',
        'This <direction> places the words of a jump or a Fine below the staff, and MNX ' +
          'states no side for either. The mark is converted without its placement.',
        context,
        element.element,
        'placement',
      )
    }
  } else {
    texts.push(drawn)
  }
  const drawnTexts = texts
    .filter((found) => found !== undefined)
    .map(({ chunks, element }) => ({ text: { ...place, chunks }, element }))
  reading.texts.push(
    ...[...drawnTexts, ...lone]
      .sort((a, b) => written.indexOf(a.element) - written.indexOf(b.element))
      .map(({ text }) => text),
  )
  if (voice !== undefined) {
    for (const dynamic of reading.dynamics) dynamic.voice = voice.value
  }
  // Only a direction with a mark to state it on names a voice in the measure.
  if (voice && (reading.texts.length > 0 || reading.dynamics.length > 0 || marksSpan)) {
    reading.voice = { value: voice.value, where: writtenAt(voice.element, context, warnings) }
  }

  // The wording at a hairpin's stop can still become a text at the place.
  reading.atCursor = shiftStops
  if (staysAtCursor) {
    const tempos = reading.tempos.map(({ value }) => value)
    const drawn = [place, ...reading.dynamics, ...reading.texts, ...tempos]
    reading.atCursor.push(...drawn, ...starts, ...reading.wedgeStops)
  }
  reading.staff = staff

  return reading
}

/**
 * The dynamics a <note> states in its <notations>, which may repeat, as the
 * <dynamics> in one may. `at` is where the note starts.
 */
export function readNoteDynamics(
  note: ElementReader,
  at: Fraction,
  state: PartState,
  warnings: WarningCollector,
  context: ReportContext,
  path: DocumentPath,
): Pick<DirectionReading, 'dynamics' | 'texts' | 'voice'> {
  const dynamics: Dynamic[] = []
  const texts: MeasureText[] = []
  const blocks = note.blocks('notations').flatMap((notations) => notations.blocks('dynamics'))
  if (blocks.length === 0) return { dynamics, texts, voice: undefined }

  const staffElement = note.child('staff')
  const named = staffElement ? readIntegerInRange(staffElement, path, 1, state.staves) : 1
  const staff = state.severalStaves ? named : undefined
  const voiceElement = note.child('voice')
  const voice = voiceElement && stated(voiceNamed(voiceElement), voiceElement)
  for (const block of blocks) {
    const placement = placementOf(block.element)
    const wording = new PendingWording()
    const marks = readDynamics(block, at, staff, placement, wording, warnings, context)
    dynamics.push(...marks)
    const trailing = wording.take()
    if (trailing === undefined) continue
    const last = marks.at(-1)
    if (last) {
      last.suffix = trailing.text
      continue
    }
    const place: TextPlace = { position: at, staff, ...(placement ? { placement } : {}) }
    const where = writtenAt(trailing.element, context, warnings)
    texts.push(loneWording({ text: trailing.text, place, where }, warnings))
  }
  if (voice === undefined) return { dynamics, texts, voice }
  for (const mark of [...dynamics, ...texts]) mark.voice = voice.value
  return {
    dynamics,
    texts,
    voice: { value: voice.value, where: writtenAt(voice.element, context, warnings) },
  }
}

// The value of each attribute that draws a word as plain text, which MNX
// text is. Any other value is reported by the sweep.
const PLAIN_WORDS: Readonly<Record<string, (value: string) => boolean>> = {
  enclosure: (value) => value === 'none',
  underline: (value) => value === '0',
  overline: (value) => value === '0',
  'line-through': (value) => value === '0',
  rotation: (value) => parseDecimal(value) === 0,
  dir: (value) => value === 'ltr',
}

/**
 * Adds a <words> or a <rehearsal> to those of its direction, as written.
 * Spacing between them is the source's, so a blank one is kept, and only an
 * empty one is passed over.
 */
function readWords(
  directionType: ElementReader,
  found: XmlElement,
  words: Stated<TextChunk>[],
): void {
  const written = text(found)
  if (written.trim() === '') {
    // Draws no letters, so nothing on it is lost.
    directionType.readWhole(found)
  } else {
    readPlainDrawing(directionType, found)
  }
  if (written !== '') words.push({ value: written, element: found })
}

/** Reads what a word or a symbol states that MNX text draws it with anyway. */
function readPlainDrawing(directionType: ElementReader, found: XmlElement): void {
  directionType.block(found)
  for (const [name, plain] of Object.entries(PLAIN_WORDS)) {
    if (plain(peekAttribute(found, name)?.trim() ?? '')) attribute(found, name)
  }
}

/** The characters MusicXML allows in a glyph name. */
const GLYPH_NAME = /^[\p{L}\p{N}._:-]+$/u

/** Adds a <symbol> to the words of its direction. A blank one names no glyph. */
function readSymbol(
  directionType: ElementReader,
  found: XmlElement,
  words: Stated<TextChunk>[],
  warnings: WarningCollector,
  context: ReportContext,
): void {
  const glyph = trimmedText(found)
  if (glyph === '') {
    directionType.readWhole(found)
  } else if (!GLYPH_NAME.test(glyph)) {
    directionType.block(found)
    warnings.addUndefinedText(found, 'and is not converted.', context, { whole: true })
  } else {
    readPlainDrawing(directionType, found)
    words.push({ value: { glyph }, element: found })
  }
}

/**
 * Adds the glyph an <other-direction> draws to the words of its direction. Its
 * text says what the glyph stands for, and is not drawn. Returns false where it
 * names no glyph that is drawn. One stating nothing at all loses nothing.
 */
function readOtherDirection(
  directionType: ElementReader,
  found: XmlElement,
  words: Stated<TextChunk>[],
): boolean {
  const glyph = peekAttribute(found, 'smufl')
  if (glyph === undefined && peeking(() => trimmedText(found)) === '') {
    directionType.readWhole(found)
    return true
  }
  // MuseScore writes "noSym" for a symbol it has no glyph name for.
  if (glyph === undefined || glyph === 'noSym' || !GLYPH_NAME.test(glyph)) return false
  if (peekAttribute(found, 'print-object') === 'no') return false
  readPlainDrawing(directionType, found)
  for (const name of ['smufl', 'print-object']) attribute(found, name)
  text(found)
  words.push({ value: { glyph }, element: found })
  return true
}

/**
 * The chunks a direction's words and symbols draw, without the space and line
 * breaks at the two ends of the text, and the first of them that draws
 * something, for a report to point at. Undefined where none does.
 */
function drawnWords(
  words: readonly Stated<TextChunk>[],
): { chunks: [TextChunk, ...TextChunk[]]; element: XmlElement } | undefined {
  const draws = ({ value }: Stated<TextChunk>) => typeof value !== 'string' || value.trim() !== ''
  const start = words.findIndex(draws)
  const opening = words[start]
  if (opening === undefined) return undefined
  const end = words.length - [...words].reverse().findIndex(draws)
  const between = words.slice(start + 1, end).map((word) => word.value)
  const last = between.pop()
  const trimStart = (chunk: TextChunk) => (typeof chunk === 'string' ? chunk.trimStart() : chunk)
  const trimEnd = (chunk: TextChunk) => (typeof chunk === 'string' ? chunk.trimEnd() : chunk)
  return {
    chunks:
      last === undefined
        ? [trimEnd(trimStart(opening.value))]
        : [trimStart(opening.value), ...between, trimEnd(last)],
    element: opening.element,
  }
}

/**
 * The color all the words and symbols that draw anything are drawn in. Where
 * they do not share one, each color is left for the sweep to report.
 */
function sharedColor(
  words: readonly Stated<TextChunk>[],
  warnings: WarningCollector,
  context: ReportContext,
): string | undefined {
  const drawing = words.filter(({ value }) => typeof value !== 'string' || value.trim() !== '')
  const [first, ...rest] = drawing.map(({ element }) => peekAttribute(element, 'color'))
  const shared = first?.toLowerCase()
  if (rest.some((color) => color?.toLowerCase() !== shared)) {
    return undefined
  }
  const [color] = drawing.map(({ element }) => readColor(element, warnings, context))
  return color?.toLowerCase()
}

/** What an <offset> states, and where it draws the marks of its direction. */
interface OffsetReading {
  drawn: PartPosition
  written: string
  element: XmlElement
}

/**
 * Where the marks of a direction are drawn: where the cursor has reached, plus
 * whatever <offset> says. The offset is often negative, to pull a mark written
 * after its note back on to it. It can carry the mark over a barline.
 */
function readOffset(
  direction: ElementReader,
  cursor: PartPosition,
  state: PartState,
  warnings: WarningCollector,
  context: ReportContext,
): OffsetReading {
  // MusicXML allows one <offset> in a <direction>.
  const element = direction.child('offset')
  if (!element) return { drawn: cursor, written: '', element: direction.element }

  // Says whether a <sound> beside the mark plays where the mark is drawn. The
  // output holds no <sound>, and an MNX mark plays where it stands.
  attribute(element, 'sound')

  const written = trimmedText(element)
  const stays = (code: WarningCode, reason: string): OffsetReading => {
    warnings.add(code, `An <offset> of ${reason}`, context, element)
    return { drawn: cursor, written, element }
  }
  // MusicXML measures an offset in divisions and allows a fractional one. One
  // that is not a number, or cannot be read exactly, is reported, and the mark
  // stays where it was written.
  if (parseDecimal(written) === undefined) {
    return stays(
      'unresolved:element-value',
      `"${written}" is not a number of divisions, and is not applied.`,
    )
  }
  const count = parseExactDecimal(written)
  if (count === undefined) {
    return stays(
      'unsupported:element',
      `"${written}" divisions cannot be read exactly, and is not applied.`,
    )
  }

  const divisions = divisionsInForce(state, warnings, context, element)
  const drawn = state.marks.reach({
    measure: cursor.measure,
    position: addFractions(cursor.position, wholeNotesOf(count, divisions)),
  })
  if (drawn === 'too far') {
    return stays(
      'unresolved:element-value',
      `${written} carries the mark more than ${String(FARTHEST_OFFSET)} measures away, or ` +
        'before the start of the score. The offset is not applied.',
    )
  }
  if (drawn === 'over a break') {
    return stays(
      'unrepresentable:element',
      `${written} carries the mark over a break between two systems. MNX draws a mark in the ` +
        'system of its measure, so the offset is not applied.',
    )
  }
  if (drawn === 'past the end') {
    return stays(
      'unrepresentable:element',
      `${written} carries the mark past the end of the score, where MNX has no measure to state ` +
        'it in. The offset is not applied.',
    )
  }
  // A rehearsal mark names the measure it is written in.
  const marksRehearsal = () =>
    direction.blocks('direction-type').some((type) => type.child('rehearsal') !== undefined)
  if (drawn.measure !== cursor.measure && marksRehearsal()) {
    return stays(
      'unrepresentable:element',
      `${written} draws a rehearsal mark in another measure than the one it names. The offset is ` +
        'not applied.',
    )
  }
  return { drawn, written, element }
}

/**
 * What wording trailing a mark can be put on. A hairpin's stop is not a mark
 * yet, so it holds the words until the pairing names the hairpin.
 */
type SuffixTarget =
  { kind: 'mark'; mark: Dynamic | OpenHairpin } | { kind: 'stop'; stop: WedgeStop }

/**
 * Puts wording on the mark it trails, as that mark's suffix, and tells whether
 * a mark took it.
 *
 * The mark cannot have a suffix yet. This runs once for each
 * <direction-type>, on a mark read in it. A stop already worded on the other
 * side keeps the first wording, because the source wrote both.
 */
function closeWithWording(target: SuffixTarget | undefined, wording: Wording): boolean {
  if (target?.kind === 'mark') target.mark.suffix = wording.text
  else if (target?.kind === 'stop' && target.stop.wording === undefined) {
    target.stop.wording = wording
  } else return false
  return true
}

/**
 * A segno or a coda drawn as a direction, at the point the direction sits. The
 * optional smufl attribute names a specific glyph, which MNX carries as the
 * sign's glyph.
 */
function readSign(
  found: XmlElement,
  at: Fraction,
  warnings: WarningCollector,
  context: ReportContext,
): Segno & Coda {
  return {
    location: at,
    glyph: attribute(found, 'smufl'),
    color: readColor(found, warnings, context),
  }
}

/** A voice a direction names, and the place its warning takes in the report. */
export interface NamedVoice {
  readonly value: string
  readonly where: WrittenAt
}

/** A mark MNX can narrow to one voice. */
type VoicedMark = MeasureText | Dynamic | Ottava

function kindOf(mark: VoicedMark): 'text' | 'ottava' | 'hairpin' | 'level' {
  if ('chunks' in mark) return 'text'
  if (!('kind' in mark)) return 'ottava'
  return mark.kind === 'gradual' ? 'hairpin' : 'level'
}

/**
 * Settles the voice each direction names, once the whole part is read and
 * its hairpins have joined their measures. MusicXML names the voice of the
 * note a direction is drawn by, and MNX narrows a mark with a voice to that
 * voice alone. So a mark keeps its voice only where two voices
 * each state a mark of the same kind at the same point on one staff, which
 * shows each mark is for its own voice. MNX names a voice by the sequence that states it, so
 * a voice no sequence of the measure has is reported, and its mark applies
 * to every voice.
 */
export class DirectionVoices implements PartCollector {
  // The voices the directions of each measure name, keyed by its index in
  // the part.
  readonly #named = new Map<number, NamedVoice[]>()

  add(at: number, voice: NamedVoice | undefined): void {
    if (voice === undefined) return
    const named = this.#named.get(at)
    if (named) named.push(voice)
    else this.#named.set(at, [voice])
  }

  finish(measures: readonly PartMeasure[], warnings: WarningCollector): void {
    measures.forEach(({ measure }, index) => {
      const named = this.#named.get(index)
      if (named === undefined) return
      const marks: VoicedMark[] = [...measure.texts, ...measure.dynamics, ...measure.ottavas]
      // The marks naming a voice, by kind, staff and point. A level and a
      // hairpin starting together, as in "p <", are one mark's two parts.
      const byPoint = new Map<string, { mark: VoicedMark; voice: string }[]>()
      for (const mark of marks) {
        if (mark.voice === undefined) continue
        const point =
          `${kindOf(mark)} ${String(mark.staff)} ` +
          `${String(mark.position.num)}/${String(mark.position.den)}`
        const group = byPoint.get(point) ?? []
        byPoint.set(point, [...group, { mark, voice: mark.voice }])
      }

      const sequenced = new Set(measure.sequences.map((sequence) => sequence.voice))
      const absent = new Set<string>()
      for (const group of byPoint.values()) {
        const own = new Set(group.map(({ voice }) => voice)).size > 1
        for (const { mark, voice } of group) {
          if (own && !sequenced.has(voice)) absent.add(voice)
          if (!own || !sequenced.has(voice)) delete mark.voice
        }
      }

      // Notes that name no voice are in the one voice the marks then apply
      // to, so nothing is lost.
      if (!measure.sequences.some((sequence) => sequence.voice !== undefined)) return
      for (const voice of named.filter((one) => absent.has(one.value))) {
        reportAt(
          voice.where,
          'inconsistent:voice',
          `This direction names voice ${voice.value}, which no note of the measure is in. ` +
            'Its marks are converted for every voice.',
          warnings,
        )
      }
    })
  }
}
