// How a part's strings are tuned, as its measures are read.
//
// MusicXML tunes each staff on its own, one <staff-tuning> for each line. A
// <scordatura> direction tunes strings again, one <accord> for each. MNX
// states one tuning for the part, and holds it in force until another replaces
// it. The part takes the tuning of the staff that is tuned first.

import type { Pitch, StringConfig, Transposition } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, child, children, trimmedText } from '../../xml/tree.js'
import { compareFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { ElementReader } from '../shared/element.js'
import { parseWholeNumber } from '../shared/numbers.js'
import type { PartTransposition } from './partTransposition.js'
import { isStep, parseSemitones } from '../shared/steps.js'
import { sameTransposition, soundingPitch } from '../shared/transposition.js'
import { canShareNote, graceIndexOf, settleGraceIndex } from '../shared/places.js'
import type { PlaceInMeasure } from '../shared/places.js'
import type { ReadingContext } from '../shared/readingContext.js'
import type { GracedMark } from '../shared/unfinished.js'
import { takeGraceIndex } from './graceMarks.js'

/** The pitch of each string, from the top one down. */
type Strings = StringConfig['strings']

/** The pitch of each string a <scordatura> names, by its number from the top one down. */
type Accords = ReadonlyMap<number, Pitch>

/** What the source writes about how one staff is tuned, and where. */
export interface TuningStatement extends GracedMark {
  readonly staff: number
  readonly position: Fraction
  readonly tuning:
    | { readonly kind: 'whole'; readonly strings: Strings; readonly element: XmlElement }
    /** A <scordatura>, whose other strings keep their pitch. */
    | {
        readonly kind: 'retuned'
        readonly accords: Accords
        readonly element: XmlElement
      }
    /** A change of transposition, where the source does not write the tuning again. */
    | { readonly kind: 'moved' }
}

/** A statement, with the transposition it sounds in. */
type SoundingStatement = TuningStatement & { readonly transposition: Transposition | undefined }

/** How a staff is tuned from one point, at the pitches it sounds. */
interface StaffTuning {
  readonly strings: Strings
  /** What states the tuning. Undefined where a change of transposition moves it. */
  readonly element: XmlElement | undefined
}

export class StringTunings {
  /** The measure's statements, in the order written. */
  #inMeasure: TuningStatement[] = []
  /** The tuning of each staff, at the pitches the source writes. */
  readonly #written = new Map<number, Strings>()
  /** The tuning of each staff, at the pitches it sounds. */
  readonly #sounding = new Map<number, Strings>()
  /** The staves the source has written a tuning for. */
  readonly #tuned = new Set<number>()
  /** The transposition each staff's tuning sounds in. */
  readonly #transpositions = new Map<number, Transposition | undefined>()
  /** The staff whose tuning the part takes: the first one tuned whole. */
  #leading: number | undefined

  add(statement: TuningStatement): void {
    const { staff, tuning } = statement
    if (tuning.kind === 'whole' || (tuning.kind === 'retuned' && filled(tuning.accords, undefined)))
      this.#leading ??= staff
    this.#tuned.add(staff)
    this.#inMeasure.push(statement)
  }

  /** The staff a tuning that names none is for: the one tuned first, else the first. */
  get tunedStaff(): number {
    return this.#leading ?? 1
  }

  /**
   * The tunings the part changes to in a measure, once the measure is read. A
   * <backup> can write a tuning after a later one, and a <scordatura> takes
   * its other strings from the one before it in time. A tuning on a staff that
   * stays apart from the one the part takes is reported.
   */
  settleMeasure(
    transposition: PartTransposition,
    /** Where the music of the measure ends. */
    end: Fraction,
    context: ReadingContext,
  ): StringConfig[] {
    // Where the transposition changes, a string sounds another pitch for the
    // same written one, so the tuning in force on a staff moves too: at the
    // next note, or at the next tuning, which can name only some strings.
    const stated: SoundingStatement[] = []
    const move = (staff: number, at: PlaceInMeasure, inForce: Transposition | undefined) => {
      if (sameTransposition(this.#transpositions.get(staff), inForce)) return
      this.#transpositions.set(staff, inForce)
      const place = { position: at.position, ...graceIndexOf(at) }
      stated.push({ ...place, staff, tuning: { kind: 'moved' }, transposition: inForce })
    }
    const inTime = [...transposition.played(), ...this.#inMeasure].sort((a, b) =>
      compareFractions(a.position, b.position),
    )
    for (const each of inTime) {
      if ('tuning' in each) {
        // The source can state the last transposition past the barline.
        const atEnd = compareFractions(each.position, end) >= 0
        const inForce = atEnd ? transposition.inForce : transposition.at(each.position)
        move(each.staff, each, inForce)
        stated.push({ ...each, transposition: inForce })
      } else {
        for (const staff of this.#tuned) move(staff, { position: each.position }, each.inForce)
      }
    }
    this.#inMeasure = []

    const configs: StringConfig[] = []
    for (const [{ position, graceIndex }, here] of byPlace(stated)) {
      const strings = this.#changeAt(here, this.tunedStaff, context)
      if (strings) configs.push({ strings, position, ...settleGraceIndex(graceIndex) })
    }
    return configs
  }

  /** Takes in the tunings stated at one point. Gives the one the part changes to, if any. */
  #changeAt(
    here: readonly SoundingStatement[],
    leading: number,
    context: ReadingContext,
  ): Strings | undefined {
    const changed = new Map<number, StaffTuning>()
    for (const statement of here) {
      const { staff, tuning, transposition } = statement
      const written = this.#stringsOf(statement, context)
      if (written === undefined) continue
      this.#written.set(staff, written)
      const strings = soundingStrings(written, transposition)
      const before = changed.get(staff)
      if (
        before?.element !== undefined &&
        tuning.kind === 'whole' &&
        !sameStrings(before.strings, strings)
      ) {
        context.report(
          'unrepresentable:string-config',
          'Two string tunings are written at the same point, and MNX states one there. The last ' +
            'is the one converted.',
          before.element,
        )
      }
      changed.set(staff, {
        strings,
        element: tuning.kind === 'moved' ? undefined : tuning.element,
      })
    }

    const inForce = this.#sounding.get(leading)
    for (const [staff, { strings }] of changed) {
      if (sameStrings(this.#sounding.get(staff), strings)) changed.delete(staff)
      else this.#sounding.set(staff, strings)
    }
    const now = this.#sounding.get(leading)
    for (const [staff, strings] of this.#sounding) {
      const { element } = changed.get(staff) ?? changed.get(leading) ?? {}
      if (element === undefined || sameStrings(strings, now)) continue
      context.report(
        'unrepresentable:string-config',
        `Staff ${String(staff)} is tuned otherwise than staff ${String(leading)}, and MNX states ` +
          `one tuning for the part. The tuning of staff ${String(leading)} is the one converted.`,
        element,
      )
    }
    return now === inForce ? undefined : now
  }

  /** The strings a statement leaves its staff tuned to, at the pitches the source writes. */
  #stringsOf({ staff, tuning }: TuningStatement, context: ReadingContext): Strings | undefined {
    const before = this.#written.get(staff)
    if (tuning.kind === 'moved') return before
    if (tuning.kind === 'whole') return tuning.strings

    const { accords, element } = tuning
    if (before && Math.max(...accords.keys()) > before.length) {
      context.report('inconsistent:staff-tuning', UNREADABLE_ACCORDS, element)
      return undefined
    }
    const strings = filled(accords, before)
    if (strings === undefined) {
      context.report(
        'unrepresentable:string-config',
        'A <scordatura> does not name every string, and the staff has no earlier tuning to give the ' +
          'others. MNX states the pitch of every string, so the tuning is not converted.',
        element,
      )
    }
    return strings
  }
}

function soundingStrings(
  [top, ...rest]: Strings,
  transposition: Transposition | undefined,
): Strings {
  const sounding = (pitch: Pitch) => (transposition ? soundingPitch(pitch, transposition) : pitch)
  return [sounding(top), ...rest.map(sounding)]
}

/**
 * The fewest strings a <scordatura> is read as naming every string of, where
 * the source has not tuned the staff before. A shorter one can name only the
 * strings that change.
 */
const FEWEST_STRINGS = 3

/**
 * Every string of a staff a <scordatura> tunes, from the top down. `before` is
 * how the staff was tuned, which gives the strings it does not name. Undefined
 * where a string has no pitch from either.
 */
function filled(accords: Accords, before: Strings | undefined): Strings | undefined {
  const count = before?.length ?? Math.max(...accords.keys())
  if (before === undefined && count < FEWEST_STRINGS) return undefined
  const [top, ...rest] = Array.from(
    { length: count },
    (_, at) => accords.get(at + 1) ?? before?.[at],
  )
  const others = rest.filter((pitch) => pitch !== undefined)
  return top === undefined || others.length < rest.length ? undefined : [top, ...others]
}

/**
 * The tunings stated at each point, from the first point on. Those before, between and
 * after the grace notes at a position are at different points.
 */
function byPlace(
  tunings: readonly SoundingStatement[],
): (readonly [PlaceInMeasure & GracedMark, SoundingStatement[]])[] {
  const groups: (readonly [PlaceInMeasure & GracedMark, SoundingStatement[]])[] = []
  const ordered = [...tunings].sort((a, b) => compareFractions(a.position, b.position))
  for (const tuning of ordered) {
    const [place, here] = groups.at(-1) ?? []
    if (place && here && canShareNote(place, tuning)) {
      takeGraceIndex(place, tuning)
      here.push(tuning)
    } else {
      groups.push([{ position: tuning.position, ...graceIndexOf(tuning) }, [tuning]])
    }
  }
  return groups
}

function sameStrings(a: Strings | undefined, b: Strings | undefined): boolean {
  if (a === undefined || b === undefined) return false
  return (
    a.length === b.length &&
    a.every((pitch, index) => {
      const other = b[index]
      return (
        pitch.step === other?.step && pitch.octave === other.octave && pitch.alter === other.alter
      )
    })
  )
}

/**
 * The strings the <staff-tuning>s of one <staff-details> tune, from the top
 * down, at the pitches the source writes. `lines` is how many lines the source
 * says the staff has, if it says.
 *
 * MNX names a string by its place in the list, so a list that leaves a string
 * out would name the others wrong. Such a tuning is reported and not converted.
 */
export function readStrings(
  details: ElementReader,
  lines: number | undefined,
  context: ReadingContext,
): { strings: Strings; element: XmlElement } | undefined {
  const tunings = details.element.children.filter(({ name }) => name === 'staff-tuning')
  const [element] = tunings
  if (element === undefined) return undefined

  const byLine = new Map<number, Pitch>()
  for (const tuning of tunings) {
    // Read whole, because one report covers a tuning that is not converted.
    details.readWhole(tuning)
    const written = attribute(tuning, 'line')
    const line = written === undefined ? undefined : parseWholeNumber(written)
    if (line === undefined || line < 1) {
      context.reportUndefinedAttribute(tuning, 'line', NOT_CONVERTED)
      return undefined
    }

    const pitch = readTunedPitch(tuning, context)
    if (pitch === 'unreadable') return undefined
    if (pitch) byLine.set(line, pitch)
  }

  // MusicXML counts the lines from the bottom.
  const fromTop = [...byLine].sort(([a], [b]) => b - a)
  const [top, ...rest] = fromTop
  const each = byLine.size === tunings.length && (lines ?? 0) <= byLine.size
  if (top === undefined || top[0] > byLine.size || !each) {
    context.report(
      'inconsistent:staff-tuning',
      'The <staff-tuning>s of a staff do not tune each of its lines once, so which string each ' +
        'one tunes cannot be read. The tuning is not converted.',
      element,
    )
    return undefined
  }
  return { strings: [top[1], ...rest.map(([, pitch]) => pitch)], element }
}

/**
 * The pitch of each string a <scordatura> names, at the pitches the source
 * writes. An <accord> that cannot be read is reported, and the tuning is not
 * converted.
 */
export function readAccords(scordatura: XmlElement, context: ReadingContext): Accords | undefined {
  // MusicXML counts the strings from the top, unlike the lines of a staff.
  const byString = new Map<number, Pitch>()
  const accords = children(scordatura, 'accord')
  for (const accord of accords) {
    const written = attribute(accord, 'string')
    const string = written === undefined ? undefined : parseWholeNumber(written)
    if (string === undefined || string < 1) {
      context.reportUndefinedAttribute(accord, 'string', NOT_CONVERTED)
      return undefined
    }
    const pitch = readTunedPitch(accord, context)
    if (pitch === 'unreadable') return undefined
    if (pitch) byString.set(string, pitch)
  }
  if (byString.size === 0 || byString.size < accords.length) {
    context.report('inconsistent:staff-tuning', UNREADABLE_ACCORDS, scordatura)
    return undefined
  }
  return byString
}

const UNREADABLE_ACCORDS =
  'The <accord>s of a <scordatura> do not state a pitch for one string each, or name a ' +
  'string the staff does not have. The tuning is not converted.'

const NOT_CONVERTED = 'and the tuning of the staff is not converted.'

/**
 * The pitch one string is tuned to. Undefined where the source leaves its step
 * or its octave out. A value MusicXML does not define is reported here.
 */
function readTunedPitch(
  tuning: XmlElement,
  context: ReadingContext,
): Pitch | 'unreadable' | undefined {
  // MusicXML allows one of each in a <staff-tuning> or an <accord>.
  const stepElement = child(tuning, 'tuning-step')
  const octaveElement = child(tuning, 'tuning-octave')
  const alterElement = child(tuning, 'tuning-alter')
  if (!stepElement || !octaveElement) return undefined

  const unreadable = (found: XmlElement) => {
    context.reportUndefinedText(found, NOT_CONVERTED)
    return 'unreadable' as const
  }
  const step = trimmedText(stepElement)
  if (!isStep(step)) return unreadable(stepElement)
  const octave = parseWholeNumber(trimmedText(octaveElement))
  if (octave === undefined || octave < 0 || octave > 9) return unreadable(octaveElement)
  if (!alterElement) return { step, octave, alter: 0 }

  const written = trimmedText(alterElement)
  const alter = parseSemitones(written)
  if (alter === undefined) return unreadable(alterElement)
  if (!alter.whole) {
    context.report(
      'unrepresentable:microtone',
      `A string is tuned to a pitch altered by ${written} semitones, which MNX cannot state: its ` +
        `alter is a whole number of them. The string is converted altered by ${String(alter.nearest)}.`,
      alterElement,
    )
  }
  return { step, octave, alter: alter.nearest }
}
