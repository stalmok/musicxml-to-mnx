// How a part's strings are tuned, as its measures are read.
//
// MusicXML tunes each staff on its own, one <staff-tuning> for each line. A
// <scordatura> direction tunes strings again, one <accord> for each. MNX
// states one tuning for the part, and holds it in force until another replaces
// it. The part takes the tuning of the staff that is tuned first.

import type { ReportContext, WarningCollector } from './collector.js'
import type { Pitch, StringConfig, Transposition } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, child, children, trimmedText } from '../xml/tree.js'
import { compareFractions } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { ElementReader } from './element.js'
import { parseWholeNumber } from './numbers.js'
import type { PartTransposition } from './partTransposition.js'
import { isStep, parseSemitones } from './steps.js'
import { sameTransposition } from './transposition.js'

/** The pitch of each string, from the top one down. */
type Strings = StringConfig['strings']

/** How one staff is tuned, and from where. */
interface StaffTuning {
  readonly staff: number
  readonly strings: Strings
  readonly position: Fraction
  /** The first <staff-tuning> of the staff, or the <scordatura>. */
  readonly element: XmlElement
  /** Whether a change of transposition moves the tuning, and the source does not write it again. */
  readonly moved?: boolean
  /** Whether it tunes again a staff tuned already, so it stands for the earlier tuning too. */
  readonly retunes?: boolean
}

export class StringTunings {
  /** The tunings read since the last note, at the pitches the source writes. */
  #written: StaffTuning[] = []
  /** The measure's tunings, at the pitches they sound. */
  #sounding: StaffTuning[] = []
  #inForce = new Map<number, Strings>()
  /** The last tuning of each staff, at the pitches the source writes. */
  #stated = new Map<number, StaffTuning>()
  /** The transposition the last note was read in. */
  #transposition: Transposition | undefined
  /** The staff whose tuning the part takes: the first one tuned. */
  #leading: number | undefined

  add(tuning: StaffTuning): void {
    this.#written.push(tuning)
  }

  /** The staff a tuning that names none is for: the one tuned first, else the first. */
  get tunedStaff(): number {
    const [first] = [...this.#stated.keys(), ...this.#written.map(({ staff }) => staff)]
    return this.#leading ?? first ?? 1
  }

  /** How a staff is tuned here, at the pitches the source writes. */
  writtenOn(staff: number): Strings | undefined {
    const last = this.#written.filter((tuning) => tuning.staff === staff).at(-1)
    return (last ?? this.#stated.get(staff))?.strings
  }

  /**
   * Moves the tunings read since the last note to the pitches they sound. The
   * <attributes> before a note can state the transposition after the tuning.
   */
  convert(transposition: PartTransposition): void {
    for (const tuning of this.#written) {
      this.#stated.set(tuning.staff, tuning)
      const [top, ...rest] = tuning.strings
      const sounding = (pitch: Pitch) => transposition.soundingNow(pitch)
      this.#sounding.push({ ...tuning, strings: [sounding(top), ...rest.map(sounding)] })
    }
    this.#written = []
  }

  /**
   * Takes in a note at `position`. Where the transposition has changed since
   * the last one, a string sounds another pitch for the same written one, so
   * the tunings in force move too.
   */
  reach(transposition: PartTransposition, position: Fraction): void {
    if (!sameTransposition(this.#transposition, transposition.inForce)) {
      const restated = new Set(this.#written.map(({ staff }) => staff))
      for (const [staff, tuning] of this.#stated) {
        if (!restated.has(staff)) this.#written.push({ ...tuning, position, moved: true })
      }
      this.#transposition = transposition.inForce
    }
    this.convert(transposition)
  }

  /**
   * The tunings the part changes to in a measure, once the measure is read. A
   * tuning on a staff that stays apart from the one the part takes is
   * reported.
   */
  settleMeasure(
    transposition: PartTransposition,
    warnings: WarningCollector,
    context: ReportContext,
  ): StringConfig[] {
    this.convert(transposition)
    const stated = this.#sounding
    this.#sounding = []

    const [first] = stated
    if (first === undefined) return []
    this.#leading ??= first.staff
    const configs: StringConfig[] = []
    for (const [position, here] of byPosition(stated)) {
      const strings = this.#changeAt(here, this.#leading, warnings, context)
      if (strings) configs.push({ strings, position })
    }
    return configs
  }

  /** Takes in the tunings stated at one point. Gives the one the part changes to, if any. */
  #changeAt(
    here: readonly StaffTuning[],
    leading: number,
    warnings: WarningCollector,
    context: ReportContext,
  ): Strings | undefined {
    const changed = new Map<number, StaffTuning>()
    for (const tuning of here) {
      const { staff, strings } = tuning
      const before = changed.get(staff)
      if (before && !tuning.retunes && !sameStrings(before.strings, strings)) {
        warnings.add(
          'unrepresentable:string-config',
          'Two string tunings are written at the same point, and MNX states one there. The last ' +
            'is the one converted.',
          context,
          before.element,
        )
      }
      changed.set(staff, tuning)
    }

    const inForce = this.#inForce.get(leading)
    for (const [staff, { strings }] of changed) {
      if (sameStrings(this.#inForce.get(staff), strings)) changed.delete(staff)
      else this.#inForce.set(staff, strings)
    }
    const now = this.#inForce.get(leading)
    for (const [staff, strings] of this.#inForce) {
      const change = changed.get(staff) ?? changed.get(leading)
      if (change === undefined || change.moved || sameStrings(strings, now)) continue
      warnings.add(
        'unrepresentable:string-config',
        `Staff ${String(staff)} is tuned otherwise than staff ${String(leading)}, and MNX states ` +
          `one tuning for the part. The tuning of staff ${String(leading)} is the one converted.`,
        context,
        change.element,
      )
    }
    return now === inForce ? undefined : now
  }
}

/** The tunings stated at each point, from the first point on. */
function byPosition(tunings: readonly StaffTuning[]): [Fraction, StaffTuning[]][] {
  const groups: [Fraction, StaffTuning[]][] = []
  const ordered = [...tunings].sort((a, b) => compareFractions(a.position, b.position))
  for (const tuning of ordered) {
    const [position, here] = groups.at(-1) ?? []
    if (position && here && compareFractions(position, tuning.position) === 0) here.push(tuning)
    else groups.push([tuning.position, [tuning]])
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
  warnings: WarningCollector,
  context: ReportContext,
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
      warnings.addUndefinedAttribute(tuning, 'line', NOT_CONVERTED, context)
      return undefined
    }

    const pitch = readTunedPitch(tuning, warnings, context)
    if (pitch === 'unreadable') return undefined
    if (pitch) byLine.set(line, pitch)
  }

  // MusicXML counts the lines from the bottom.
  const fromTop = [...byLine].sort(([a], [b]) => b - a)
  const [top, ...rest] = fromTop
  const each = byLine.size === tunings.length && (lines ?? 0) <= byLine.size
  if (top === undefined || top[0] > byLine.size || !each) {
    warnings.add(
      'inconsistent:staff-tuning',
      'The <staff-tuning>s of a staff do not tune each of its lines once, so which string each ' +
        'one tunes cannot be read. The tuning is not converted.',
      context,
      element,
    )
    return undefined
  }
  return { strings: [top[1], ...rest.map(([, pitch]) => pitch)], element }
}

/**
 * The fewest strings a <scordatura> is read as naming every string of, where
 * the source has not tuned the staff before. A shorter one can name only the
 * strings that change.
 */
const FEWEST_STRINGS = 3

/**
 * The strings a <scordatura> leaves its staff tuned to, from the top down, at
 * the pitches the source writes. `before` is how the staff was tuned, which
 * gives the strings it does not name.
 */
export function readScordatura(
  scordatura: XmlElement,
  before: Strings | undefined,
  warnings: WarningCollector,
  context: ReportContext,
): Strings | undefined {
  // MusicXML counts the strings from the top, unlike the lines of a staff.
  const byString = new Map<number, Pitch>()
  const accords = children(scordatura, 'accord')
  for (const accord of accords) {
    const written = attribute(accord, 'string')
    const string = written === undefined ? undefined : parseWholeNumber(written)
    if (string === undefined || string < 1) {
      warnings.addUndefinedAttribute(accord, 'string', NOT_CONVERTED, context)
      return undefined
    }
    const pitch = readTunedPitch(accord, warnings, context)
    if (pitch === 'unreadable') return undefined
    if (pitch) byString.set(string, pitch)
  }

  const highest = Math.max(0, ...byString.keys())
  if (
    byString.size === 0 ||
    byString.size < accords.length ||
    highest > (before?.length ?? highest)
  ) {
    warnings.add(
      'inconsistent:staff-tuning',
      'The <accord>s of a <scordatura> do not state a pitch for one string each, or name a ' +
        'string the staff does not have. The tuning is not converted.',
      context,
      scordatura,
    )
    return undefined
  }

  const [top, ...rest] = Array.from(
    { length: before?.length ?? highest },
    (_, at) => byString.get(at + 1) ?? before?.[at],
  )
  const others = rest.filter((pitch) => pitch !== undefined)
  const whole = others.length === rest.length && (before !== undefined || highest >= FEWEST_STRINGS)
  if (top === undefined || !whole) {
    warnings.add(
      'unrepresentable:string-config',
      'A <scordatura> does not name every string, and the staff has no earlier tuning to give the ' +
        'others. MNX states the pitch of every string, so the tuning is not converted.',
      context,
      scordatura,
    )
    return undefined
  }
  return [top, ...others]
}

const NOT_CONVERTED = 'and the tuning of the staff is not converted.'

/**
 * The pitch one string is tuned to. Undefined where the source leaves its step
 * or its octave out. A value MusicXML does not define is reported here.
 */
function readTunedPitch(
  tuning: XmlElement,
  warnings: WarningCollector,
  context: ReportContext,
): Pitch | 'unreadable' | undefined {
  // MusicXML allows one of each in a <staff-tuning> or an <accord>.
  const stepElement = child(tuning, 'tuning-step')
  const octaveElement = child(tuning, 'tuning-octave')
  const alterElement = child(tuning, 'tuning-alter')
  if (!stepElement || !octaveElement) return undefined

  const unreadable = (found: XmlElement) => {
    warnings.addUndefinedText(found, NOT_CONVERTED, context)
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
    warnings.add(
      'unrepresentable:microtone',
      `A string is tuned to a pitch altered by ${written} semitones, which MNX cannot state: its ` +
        `alter is a whole number of them. The string is converted altered by ${String(alter.nearest)}.`,
      context,
      alterElement,
    )
  }
  return { step, octave, alter: alter.nearest }
}
