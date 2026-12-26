// Reading a <direction>: the dynamics, tempo marks and other instructions
// that sit between the notes rather than on them.
//
// A <direction> holds one or more <direction-type>s and appears at wherever
// the cursor has reached in the measure. A dynamic and a text belong to the
// part's measure at that position; a metronome mark belongs to the score's measure,
// since a tempo is the whole score's. Much of what a direction can carry has
// no home in MNX, and is reported.

import type { Fraction } from '../../fraction.js'
import type { TextChunk } from '../../model/score.js'
import type { ReadJump, UndrawnSign } from '../part/globalMeasures.js'
import type { WrittenAt } from '../shared/collector.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, children, peekAttribute, peeking, text, trimmedText } from '../../xml/tree.js'
import { readColor } from '../shared/color.js'
import { readDirectionPlace } from './directionPlace.js'
import type { DirectionPlace, MarkedAt } from './directionPlace.js'
import { readAccords } from '../part/stringTunings.js'
import type { TuningStatement } from '../part/stringTunings.js'
import { stated } from '../shared/element.js'
import type { ElementReader, Stated } from '../shared/element.js'
import { voiceNamed } from '../shared/voiceName.js'
import type { PartCollector, PartMeasure } from '../part/partCollector.js'
import { parseDecimal, readIntegerInRange } from '../shared/numbers.js'
import type { HasGraceNotesAt } from '../shared/timeline.js'
import type { OpenHairpin, PlacedPoint, WedgeStop } from '../part/spanners.js'
import { placementOf } from '../notation/marks.js'
import type { SoundTempo, StatedTempo } from '../part/measureMarks.js'
import type { PartState } from '../part/state.js'
import type {
  GracedMark,
  ReadDynamic,
  ReadFine,
  ReadOttava,
  ReadSign,
  ReadText,
} from '../shared/unfinished.js'
import { elementLoss } from '../shared/unrepresentable.js'
import { PendingWording, loneWording } from '../shared/wording.js'
import type { TextPlace, Wording } from '../shared/wording.js'
import { readDynamics } from './dynamics.js'
import { readMetronome } from './metronome.js'
import { readOctaveShift } from './octaveShifts.js'
import { readWedge } from './hairpins.js'
import { readSound, soundSigns } from './sounds.js'
import type { MeasureContext, PartContext, ReadingContext } from '../shared/readingContext.js'

/** What one <direction> was found to carry. */
export interface DirectionReading {
  /** The measure the dynamics, the texts and the tempos are drawn in. */
  measure: number
  dynamics: ReadDynamic[]
  texts: ReadText[]
  tempos: StatedTempo[]
  segnos: Stated<ReadSign>[]
  codas: Stated<ReadSign>[]
  fines: Stated<ReadFine>[]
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
  markedAt: MarkedAt,
  hasGraceNotesAt: HasGraceNotesAt,
  state: PartState,
  context: MeasureContext,
): DirectionReading {
  const place = readDirectionPlace(element, markedAt, hasGraceNotesAt, state, context)
  const direction = new DirectionMarks(element, place, state, context)
  for (const directionType of element.blocks('direction-type')) direction.readType(directionType)
  direction.reportSignsBelow()
  // Read after the direction types, so that a <metronome> beside it has
  // already had its say about the tempo. Whether a <sound tempo> echoes a
  // mark waits for the end of the score, because the mark can be drawn by a
  // later <direction> at the same point, or by another part.
  for (const sound of element.blocks('sound')) direction.readSound(sound)
  direction.reportOffsetOverBarline()
  // After the <sound>, which says whether the words draw a jump or a Fine.
  direction.settleTexts()
  direction.settleVoice()
  return direction.finish()
}

/** The marks of one direction, gathered as its elements are read. */
class DirectionMarks {
  readonly #element: XmlElement
  readonly #place: DirectionPlace
  /** Where the direction draws its text. */
  readonly #textPlace: TextPlace
  readonly #state: PartState
  readonly #context: MeasureContext
  readonly #reading: DirectionReading

  // The <words> and <symbol>s of one direction are drawn as one text, in
  // document order, and its <rehearsal> marks as another.
  readonly #words: Stated<TextChunk>[] = []
  readonly #rehearsals: Stated<TextChunk>[] = []
  /** Dynamic wording that qualifies no mark, each a text of its own. */
  readonly #lone: { text: ReadText; element: XmlElement }[] = []
  /** Every element that draws text, in document order. */
  readonly #written: XmlElement[] = []

  /** The hairpins and the octave shifts that start here. */
  readonly #starts: GracedMark[] = []
  readonly #shiftStops: GracedMark[] = []
  /**
   * Whether the direction starts a hairpin or an octave shift, or words a
   * hairpin, which takes the voice.
   */
  #marksSpan = false
  /** The string tunings of the direction, which stay in its measure. */
  readonly #tunings: TuningStatement[] = []

  constructor(
    { element }: ElementReader,
    place: DirectionPlace,
    state: PartState,
    context: MeasureContext,
  ) {
    const { offset, staff, placement, voice } = place
    this.#element = element
    this.#place = place
    this.#textPlace = {
      position: offset.drawn.position,
      staff,
      ...(placement !== undefined ? { placement } : {}),
      ...(voice !== undefined ? { voice: voice.value } : {}),
    }
    this.#state = state
    this.#context = context
    this.#reading = {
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
      staff,
    }
  }

  /** Reads one <direction-type>. */
  readType(directionType: ElementReader): void {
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
        case 'dynamics':
          lastMark = this.#readLevels(directionType.block(found), wording) ?? lastMark
          break
        case 'metronome':
          this.#readTempo(directionType.block(found))
          break
        case 'octave-shift':
          // Read plainly, being an empty element.
          directionType.children('octave-shift')
          this.#readOctaveShift(found)
          break
        case 'wedge':
          // Read plainly, being an empty element.
          directionType.children('wedge')
          lastMark = this.#readHairpin(found, wording) ?? lastMark
          break
        case 'scordatura':
          // Read whole, because one report covers a tuning that is not converted.
          directionType.readWhole(found)
          this.#readTuning(found)
          break
        case 'words':
          readWords(directionType, found, this.#words)
          this.#written.push(found)
          break
        case 'symbol':
          readSymbol(directionType, found, this.#words, this.#context)
          this.#written.push(found)
          break
        case 'rehearsal':
          readWords(directionType, found, this.#rehearsals)
          this.#written.push(found)
          reportSquare(found, this.#context)
          break
        // A segno and a coda belong to the score's measure, like a tempo, not
        // to the part they are written in.
        case 'segno':
          // Read plainly, being an empty element.
          directionType.children('segno')
          this.#reading.segnos.push(this.#readSign(found))
          break
        case 'coda':
          // Read plainly, being an empty element.
          directionType.children('coda')
          this.#reading.codas.push(this.#readSign(found))
          break
        default:
          this.#readOtherType(directionType, found)
      }
    }
    this.#placeTrailing(wording, lastMark)
  }

  /** Reads the plain dynamics, and gives the last, which wording after it qualifies. */
  #readLevels(dynamics: ElementReader, wording: PendingWording): SuffixTarget | undefined {
    const { offset, staff, placement } = this.#place
    const { position } = offset.drawn
    const marks = readDynamics(dynamics, position, staff, placement, wording, this.#context)
    this.#reading.dynamics.push(...marks)
    const last = marks.at(-1)
    return last && { kind: 'mark', mark: last }
  }

  #readTempo(metronome: ElementReader): void {
    const { element } = metronome
    const { location } = this.#context
    for (const tempo of readMetronome(
      metronome,
      this.#place.offset.drawn.position,
      this.#context,
    )) {
      this.#reading.tempos.push({ value: tempo, element, context: location })
    }
  }

  #readOctaveShift(found: XmlElement): void {
    const shift = readOctaveShift(found, this.#place, this.#state, this.#context)
    if (shift?.edge === 'start') {
      this.#marksSpan = true
      this.#starts.push(shift.shift)
    } else if (shift?.edge === 'continue') {
      this.#placePoint(shift.point)
    } else if (shift) {
      this.#placePoint(shift.stop)
      this.#shiftStops.push(shift.stop)
    }
  }

  /** Reads an edge of a hairpin, and gives what wording after it qualifies. */
  #readHairpin(found: XmlElement, wording: PendingWording): SuffixTarget | undefined {
    const held = this.#state.marks.of(this.#reading.measure).dynamics
    const slot = held.length + this.#reading.dynamics.length
    const wedge = readWedge(found, this.#place, slot, this.#state, this.#context)
    if (wedge?.edge === 'start') {
      const { hairpin } = wedge
      this.#marksSpan = true
      this.#starts.push(hairpin)
      const prefix = wording.take()
      if (prefix !== undefined) hairpin.prefix = prefix.text
      return { kind: 'mark', mark: hairpin }
    }
    if (wedge?.edge === 'continue') this.#placePoint(wedge.point)
    if (wedge?.edge !== 'stop') return undefined

    const { stop } = wedge
    this.#placePoint(stop)
    this.#reading.wedgeStops.push(stop)
    // Wording at a closing edge trails the mark. Words pending at the
    // stop wait on it until the pairing names the hairpin. Wording
    // after the stop closes the same stop.
    const suffix = wording.take()
    if (suffix !== undefined) {
      this.#marksSpan = true
      stop.wording = this.#wordingHere(suffix)
    }
    return { kind: 'stop', stop }
  }

  #placePoint(point: PlacedPoint): void {
    const { placement } = this.#place
    if (placement === undefined) return
    point.side = { placement, where: this.#context.writtenAt(this.#element) }
  }

  #readTuning(scordatura: XmlElement): void {
    const { namedStaff, takesEffect } = this.#place
    const staff = namedStaff ?? this.#state.tunings.tunedStaff
    const accords = readAccords(scordatura, this.#context)
    if (!accords) return
    const tuning = { kind: 'retuned', accords, element: scordatura } as const
    const statement: TuningStatement = { staff, position: takesEffect, tuning }
    this.#state.tunings.add(statement)
    this.#tunings.push(statement)
  }

  /**
   * A segno or a coda drawn as a direction, at the point the direction sits. The
   * optional smufl attribute names a specific glyph, which MNX carries as the
   * sign's glyph.
   */
  #readSign(found: XmlElement): Stated<ReadSign> {
    const value = {
      location: this.#place.takesEffect,
      glyph: attribute(found, 'smufl'),
      color: readColor(found, this.#context),
      ...(this.#isWorded() ? { worded: true } : {}),
    }
    return { value, element: found }
  }

  /** Whether the direction draws words, beside whatever else it draws. */
  #isWorded(): boolean {
    return peeking(() =>
      children(this.#element, 'direction-type').some((type) =>
        children(type, 'words').some((words) => trimmedText(words) !== ''),
      ),
    )
  }

  /** Reads a glyph an <other-direction> draws, and reports any type not converted. */
  #readOtherType(directionType: ElementReader, found: XmlElement): void {
    if (found.name === 'other-direction' && readOtherDirection(directionType, found, this.#words)) {
      this.#written.push(found)
      return
    }
    // Accounted for by the warning below, which names the whole of it.
    directionType.skip(found.name)
    const loss = elementLoss(found.name)
    this.#context.report(loss.code, `A <${found.name}> direction ${loss.ending}`, found)
  }

  /** Closes the last mark of a <direction-type> with the wording left over, or writes it as text. */
  #placeTrailing(pending: PendingWording, lastMark: SuffixTarget | undefined): void {
    const trailing = pending.take()
    if (trailing === undefined) return
    const wording = this.#wordingHere(trailing)
    if (closeWithWording(lastMark, wording)) {
      this.#marksSpan = true
      return
    }
    const { element } = trailing
    this.#lone.push({ text: loneWording(wording, this.#context.warnings), element })
    this.#written.push(element)
  }

  #wordingHere({ text, element }: { text: string; element: XmlElement }): Wording {
    return { text, place: this.#textPlace, where: this.#context.writtenAt(element) }
  }

  /**
   * How many marks the direction has that MNX states no side for. A segno, a
   * coda and a tempo are drawn above the staff, so only one placed below loses
   * its side. A dynamic beside it takes the placement and keeps it.
   */
  #sideless(): number {
    const { segnos, codas, tempos } = this.#reading
    return segnos.length + codas.length + tempos.length
  }

  reportSignsBelow(): void {
    if (this.#place.placement !== 'below' || this.#sideless() === 0) return
    this.#context.report(
      'unrepresentable:attribute',
      'This <direction> places a segno, a coda or a tempo below the staff, and MNX ' +
        'states no side for any of them. The mark is converted without its placement.',
      this.#element,
      'placement',
    )
  }

  readSound(sound: ElementReader): void {
    const { element } = sound
    const { takesEffect, offset } = this.#place
    const played = readSound(sound, takesEffect, this.#state.instruments, this.#context)
    if (played.fine) this.#reading.fines.push({ value: played.fine, element })
    this.#reading.jumps.push(...played.jumps.map((jump) => ({ value: jump, element })))
    // Moved with the mark it can echo.
    if (played.tempo) {
      this.#reading.soundTempos.push({ ...played.tempo, position: offset.drawn.position })
    }
    this.#reading.undrawn.push(...soundSigns(played, element))
  }

  /** Reports an offset that draws a mark in another measure than MNX states it in. */
  reportOffsetOverBarline(): void {
    const { segnos, codas, fines, jumps } = this.#reading
    const staysPut = [this.#tunings, segnos, codas, fines, jumps].some(({ length }) => length > 0)
    if (!this.#place.leavesMeasure || !staysPut) return
    const { written, element } = this.#place.offset
    this.#context.report(
      'unrepresentable:element',
      `An <offset> of ${written} draws this mark in another measure than it takes effect ` +
        'in, and MNX states only where it takes effect. The mark stays in the measure it is ' +
        'written in.',
      element,
    )
  }

  /**
   * Writes the words as a text, or drops them where they draw a jump or a Fine.
   * MNX draws those from what they are and states no wording for them. A
   * rehearsal mark names a place in the score, and is never that wording.
   */
  settleTexts(): void {
    const words = drawnWords(this.#words)
    const texts = [drawnWords(this.#rehearsals)]
    if (words && (this.#reading.jumps.length > 0 || this.#reading.fines.length > 0)) {
      this.#dropJumpWording(words)
    } else {
      texts.push(words)
    }
    const drawn = texts
      .filter((found) => found !== undefined)
      .map(({ chunks, element }) => ({ text: { ...this.#textPlace, chunks }, element }))
    this.#reading.texts.push(
      ...[...drawn, ...this.#lone]
        .sort((a, b) => this.#written.indexOf(a.element) - this.#written.indexOf(b.element))
        .map(({ text }) => text),
    )
  }

  /** Reports the words that draw a jump or a Fine. A Fine takes their color. */
  #dropJumpWording({ chunks, element }: DrawnWords): void {
    // MNX states no color on a jump.
    if (this.#reading.jumps.length === 0) {
      const color = sharedColor(this.#words, this.#context)
      if (color !== undefined) {
        this.#reading.fines = this.#reading.fines.map((fine) => ({
          ...fine,
          value: { ...fine.value, color },
        }))
      }
    }
    const wording = chunks.map((chunk) => (typeof chunk === 'string' ? chunk : chunk.glyph))
    this.#context.report(
      'unrepresentable:jump-wording',
      `The words "${wording.join('')}" draw the jump or Fine this direction states. ` +
        'MNX draws those itself and states no wording for them, so the words are not ' +
        'written as text.',
      element,
    )
    // The report of a segno, a coda or a tempo names this placement already.
    if (this.#place.placement === 'below' && this.#sideless() === 0) {
      this.#context.report(
        'unrepresentable:attribute',
        'This <direction> places the words of a jump or a Fine below the staff, and MNX ' +
          'states no side for either. The mark is converted without its placement.',
        this.#element,
        'placement',
      )
    }
  }

  /** Gives the voice the direction names to its dynamics and to its reading. */
  settleVoice(): void {
    const { voice } = this.#place
    if (voice === undefined) return
    const { dynamics, texts } = this.#reading
    for (const dynamic of dynamics) dynamic.voice = voice.value
    // Only a direction with a mark to state it on names a voice in the measure.
    if (texts.length > 0 || dynamics.length > 0 || this.#marksSpan) {
      this.#reading.voice = { value: voice.value, where: this.#context.writtenAt(voice.element) }
    }
  }

  /** The direction as read, with the marks that stand where the cursor does. */
  finish(): DirectionReading {
    const { dynamics, texts, tempos, segnos, codas, fines, jumps, wedgeStops } = this.#reading
    // An octave shift ends at the cursor whatever an <offset> says.
    this.#reading.atCursor.push(...this.#shiftStops)
    if (this.#place.staysAtCursor) {
      this.#reading.atCursor.push(
        // The wording at a hairpin's stop can still become a text at the place.
        this.#textPlace,
        ...dynamics,
        ...texts,
        ...tempos.map(({ value }) => value),
        ...this.#starts,
        ...wedgeStops,
      )
    }
    // These take effect at the cursor too where an <offset> draws them in another measure.
    if (this.#place.staysAtCursor || this.#place.leavesMeasure) {
      this.#reading.atCursor.push(
        ...[...segnos, ...codas, ...fines, ...jumps].map(({ value }) => value),
        ...this.#tunings,
      )
    }
    return this.#reading
  }
}

/**
 * The dynamics a <note> states in its <notations>, which may repeat, as the
 * <dynamics> in one may. `at` is where the note starts.
 */
export function readNoteDynamics(
  note: ElementReader,
  at: Fraction,
  state: PartState,
  context: ReadingContext,
): Pick<DirectionReading, 'dynamics' | 'texts' | 'voice'> {
  const dynamics: ReadDynamic[] = []
  const texts: ReadText[] = []
  const blocks = note.blocks('notations').flatMap((notations) => notations.blocks('dynamics'))
  if (blocks.length === 0) return { dynamics, texts, voice: undefined }

  const staffElement = note.child('staff')
  const named = staffElement
    ? readIntegerInRange(staffElement, context.path, 1, state.staves.count)
    : 1
  const staff = state.staves.several ? named : undefined
  const voiceElement = note.child('voice')
  const voice = voiceElement && stated(voiceNamed(voiceElement), voiceElement)
  for (const block of blocks) {
    const placement = placementOf(block.element)
    const wording = new PendingWording()
    const marks = readDynamics(block, at, staff, placement, wording, context)
    dynamics.push(...marks)
    const trailing = wording.take()
    if (trailing === undefined) continue
    const last = marks.at(-1)
    if (last) {
      last.suffix = trailing.text
      continue
    }
    const place: TextPlace = { position: at, staff, ...(placement ? { placement } : {}) }
    const where = context.writtenAt(trailing.element)
    texts.push(loneWording({ text: trailing.text, place, where }, context.warnings))
  }
  if (voice === undefined) return { dynamics, texts, voice }
  for (const mark of [...dynamics, ...texts]) mark.voice = voice.value
  return {
    dynamics,
    texts,
    voice: { value: voice.value, where: context.writtenAt(voice.element) },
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

/** Reports the square a <rehearsal> stating no enclosure is drawn in. */
function reportSquare(rehearsal: XmlElement, context: ReadingContext): void {
  if (peekAttribute(rehearsal, 'enclosure') !== undefined || text(rehearsal).trim() === '') return
  context.report(
    'unrepresentable:attribute',
    'A <rehearsal> states no enclosure, so it is drawn in a square, and MNX text ' +
      'states no enclosure. The mark is converted without its square.',
    rehearsal,
  )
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
  context: ReadingContext,
): void {
  const glyph = trimmedText(found)
  if (glyph === '') {
    directionType.readWhole(found)
  } else if (!GLYPH_NAME.test(glyph)) {
    directionType.block(found)
    context.reportUndefinedText(found, 'and is not converted.', { whole: true })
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

interface DrawnWords {
  chunks: [TextChunk, ...TextChunk[]]
  element: XmlElement
}

/**
 * The chunks a direction's words and symbols draw, without the space and line
 * breaks at the two ends of the text, and the first of them that draws
 * something, for a report to point at. Undefined where none does.
 */
function drawnWords(words: readonly Stated<TextChunk>[]): DrawnWords | undefined {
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
  context: ReadingContext,
): string | undefined {
  const drawing = words.filter(({ value }) => typeof value !== 'string' || value.trim() !== '')
  const [first, ...rest] = drawing.map(({ element }) => peekAttribute(element, 'color'))
  const shared = first?.toLowerCase()
  if (rest.some((color) => color?.toLowerCase() !== shared)) {
    return undefined
  }
  const [color] = drawing.map(({ element }) => readColor(element, context))
  return color?.toLowerCase()
}

/**
 * What wording trailing a mark can be put on. A hairpin's stop is not a mark
 * yet, so it holds the words until the pairing names the hairpin.
 */
type SuffixTarget =
  { kind: 'mark'; mark: ReadDynamic | OpenHairpin } | { kind: 'stop'; stop: WedgeStop }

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

/** A voice a direction names, and where it names it. */
export interface NamedVoice {
  readonly value: string
  readonly where: WrittenAt
}

/** A mark MNX can narrow to one voice. */
type VoicedMark = ReadText | ReadDynamic | ReadOttava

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

  finish(measures: readonly PartMeasure[], { warnings }: PartContext): void {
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
        warnings.add(
          'inconsistent:voice',
          `This direction names voice ${voice.value}, which no note of the measure is in. ` +
            'Its marks are converted for every voice.',
          voice.where.context,
          voice.where.element,
        )
      }
    })
  }
}
