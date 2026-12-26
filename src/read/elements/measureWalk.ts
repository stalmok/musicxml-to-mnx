// The cursor through a measure, walked ahead of the reader to find where the
// measure's statements stand in time, and where a pickup ends. The cursor moves by the rules the
// measure builder's does. The part reader reports or refuses whatever is
// broken, so nothing here reports anything, and a value it cannot read counts
// as nothing.

import { unlessRefused } from '../../errors.js'
import {
  addFractions,
  compareFractions,
  divideFractions,
  fraction,
  isZero,
  multiplyFractions,
  negate,
  subtractFractions,
} from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { NoteValue, TimeSignature } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, child, children, peeking, trimmedText } from '../../xml/tree.js'
import { ASSUMED_DIVISIONS, lengthOfDuration, readDivisions } from '../part/divisions.js'
import { noteLength } from '../shared/duration.js'
import { endsTwoNoteTremolo, sameBracket } from '../notation/eventNotations.js'
import { voiceNamed } from '../shared/voiceName.js'
import {
  holdsTremoloShare,
  impliedTupletRatio,
  pairTupletRatio,
  readCountedRatio,
  statedTupletRatio,
  withoutTremoloShare,
} from '../notes/noteTuplets.js'
import { backedUpOverRest } from '../shared/earlyRests.js'
import type { EarlyRests } from '../shared/earlyRests.js'
import { ElementReader } from '../shared/element.js'
import { parseExactDecimal } from '../shared/numbers.js'
import { lengthOfTime } from '../part/partSignatures.js'
import type { PlacedAttributes } from '../part/partTransposition.js'
import { RepeatedRests } from '../measure/repeatedRests.js'
import {
  DroppedStarts,
  nestedByStops,
  quantityLength,
  ratioOf,
  tupletLevels,
} from '../notation/tuplets.js'
import type { StartedTogether } from '../notation/tuplets.js'
import { writtenValueOf } from '../notes/writtenValues.js'

/**
 * Walks the children of a measure that opens in `divisions`, and gives the
 * divisions it ends in. `reach` takes each child with where the cursor stands
 * before and after it, and how far the measure has run. A chord member moves no
 * cursor and is passed over.
 * `measureLasts` gives how long a rest marked as the measure's lasts, asked
 * where such a rest is reached that states no <duration>, with the value the rest
 * is written as. See EarlyRests for `earlyRests`.
 */
export function walkMeasure(
  measure: XmlElement,
  divisions: Fraction,
  measureLasts: (rest: XmlElement, written: NoteValue | undefined) => Fraction | undefined,
  earlyRests: ReadonlySet<XmlElement>,
  reach: (found: XmlElement, from: Fraction, to: Fraction, furthest: Fraction) => void,
): Fraction {
  let inForce = divisions
  let cursor = fraction(0)
  let furthest = fraction(0)
  // How long the early rest the cursor just passed lasts.
  let earlyRest: Fraction | undefined
  const repeatedRests = new RepeatedRests(measure)
  const tuplets = new OpenRatios()
  const durationOf = (found: XmlElement) => {
    const duration = child(found, 'duration')
    return duration && unlessRefused(() => lengthOfDuration(duration, inForce, []))
  }
  // A grace note takes none of the measure's time, whatever it states. A
  // note stating no <duration> lasts its written value as its ratio scales
  // it, except a rest marked as the measure's, which lasts the measure where
  // a time signature says how long that is.
  // The rest that repeats the rests before it moves the cursor, and the
  // measure does not grow by it.
  const read = (note: XmlElement, at: Fraction): { lasts: Fraction; repeats: boolean } => {
    const duration = durationOf(note)
    const written = unlessRefused(() =>
      writtenValueOf(child(note, 'type'), children(note, 'dot').length, []),
    )
    const rest = child(note, 'rest')
    const repeats = repeatedRests.take(note, at, duration, written)
    const ratio = tuplets.take(note, at, written, duration)
    if (child(note, 'grace')) return { lasts: fraction(0), repeats }
    const measured =
      !duration && rest && attribute(rest, 'measure') === 'yes'
        ? measureLasts(note, written)
        : undefined
    if (earlyRests.has(note)) earlyRest = measured
    const length = noteLength(duration, measured, written, ratio)
    return { lasts: length ?? fraction(0), repeats }
  }

  for (const found of measure.children) {
    let from = cursor
    let grows = false
    if (found.name === 'forward' || found.name === 'backup') {
      const by = durationOf(found) ?? fraction(0)
      cursor = addFractions(cursor, found.name === 'forward' ? by : negate(by))
      if (earlyRest) {
        const at = backedUpOverRest(cursor, earlyRest)
        if (at !== cursor) earlyRest = undefined
        cursor = at
      }
      grows = true
    } else if (found.name === 'note') {
      if (child(found, 'chord')) {
        tuplets.takeChordNote(found)
        continue
      }
      // Written out, a note before the measure start stands at the start.
      if (compareFractions(cursor, fraction(0)) < 0) from = fraction(0)
      earlyRest = undefined
      const { lasts, repeats } = read(found, from)
      cursor = addFractions(from, lasts)
      grows = !repeats && !isZero(lasts)
    } else if (found.name === 'attributes') {
      inForce = divisionsAfter(found, inForce)
    }
    if (grows && compareFractions(cursor, furthest) > 0) furthest = cursor
    reach(found, from, cursor, furthest)
  }
  return inForce
}

const NONE: ReadonlySet<XmlElement> = new Set()

/** Whether an <attributes> can change the transposition the notes follow. */
function canTranspose(attributes: XmlElement): boolean {
  return attributes.children.some(({ name }) => name === 'transpose' || name === 'staves')
}

/**
 * Every <attributes> of a part that can change its transposition, by measure,
 * in document order. `times` is the time signature each measure is read in, and
 * `early` the early rests of each.
 */
export function placeAttributes(
  part: XmlElement,
  times: readonly (TimeSignature | undefined)[],
  early: readonly EarlyRests[],
): PlacedAttributes[][] {
  return peeking(() => {
    let divisions = ASSUMED_DIVISIONS
    return children(part, 'measure').map((measure, index) => {
      const attributes = children(measure, 'attributes')
      if (!attributes.some(canTranspose)) {
        divisions = attributes.reduce(divisionsAfterEach, divisions)
        return []
      }
      const placed: PlacedAttributes[] = []
      let before: XmlElement[] = []
      let keys: XmlElement[] = []
      const time = times[index]
      const measureLasts = () => time && lengthOfTime(time)
      const earlyRests = early[index]?.earlyRests ?? NONE
      divisions = walkMeasure(measure, divisions, measureLasts, earlyRests, (found, from, to) => {
        if (found.name === 'attributes') {
          if (canTranspose(found)) {
            const position = compareFractions(from, fraction(0)) < 0 ? fraction(0) : from
            placed.push({ element: found, position, before })
            before = []
          }
          keys.push(...children(found, 'key'))
        } else if (found.name === 'note' && compareFractions(from, to) === 0) {
          before.push(...keys, found)
          keys = []
        } else if (['note', 'backup', 'forward'].includes(found.name)) {
          before = []
          keys = []
        }
      })
      return placed
    })
  })
}

/** A part, and the time signature each of its measures is read in. */
export interface TimedPart {
  readonly element: XmlElement
  readonly times: readonly (TimeSignature | undefined)[]
}

/**
 * How long each pickup of the score lasts, by its measure: as far as the notes
 * of its longest part run. An implicit measure is read as a pickup, whichever
 * part states it.
 */
export function pickupLengths(parts: readonly TimedPart[]): Map<number, Fraction> {
  return peeking(() => {
    const measured = parts.map(({ element, times }) => ({
      measures: children(element, 'measure'),
      times,
    }))
    const lengths = new Map<number, Fraction>()
    for (const { measures } of measured) {
      measures.forEach((measure, index) => {
        if (attribute(measure, 'implicit') === 'yes') lengths.set(index, fraction(0))
      })
    }
    for (const { measures, times } of measured) {
      let divisions = ASSUMED_DIVISIONS
      measures.forEach((measure, index) => {
        let longest = lengths.get(index)
        if (longest === undefined) {
          divisions = children(measure, 'attributes').reduce(divisionsAfterEach, divisions)
          return
        }
        const time = times[index]
        const measureLasts = () => time && lengthOfTime(time)
        divisions = walkMeasure(
          measure,
          divisions,
          measureLasts,
          // An early rest makes the measure as long as its time signature, however
          // the source counts back over it.
          NONE,
          (_found, _from, _to, furthest) => {
            if (longest && compareFractions(furthest, longest) > 0) longest = furthest
          },
        )
        lengths.set(index, longest)
      })
    }
    return lengths
  })
}

const divisionsAfterEach = (before: Fraction, attributes: XmlElement): Fraction =>
  divisionsAfter(attributes, before)

/** The divisions in force after an <attributes>. */
function divisionsAfter(attributes: XmlElement, before: Fraction): Fraction {
  const stated = child(attributes, 'divisions')
  return (stated && unlessRefused(() => readDivisions(stated, []))) ?? before
}

/** A tuplet that a <tuplet> marker opened. */
interface OpenTuplet extends StartedTogether {
  /** Its own share of the ratio in force inside it. */
  readonly ratio: Fraction
  readonly startsOn: XmlElement
  /** The written length it holds so far. */
  holds: Fraction
}

/** What scales the notes of a voice that state no ratio. */
interface OpenAround {
  /** The open tuplets, outermost first. */
  tuplets: OpenTuplet[]
  /** What a note of the two-note tremolo the note before started is scaled by. */
  tremolo: Fraction | undefined
  /** Where what the voice holds so far ends. */
  end: Fraction
  /** The tuplets that start on a later note of a chord, which the builder opens none for. */
  readonly dropped: DroppedStarts
}

/** The note or chord written last, which a later note of a chord joins. */
interface LastTaken {
  readonly voice: OpenAround
  /** The <tuplet> markers of its first note. */
  readonly markers: readonly XmlElement[]
}

/** The tuplets and the two-note tremolo open in each voice, which scale its notes. */
class OpenRatios {
  readonly #open = new Map<string | undefined, OpenAround>()
  #last: LastTaken | undefined

  /**
   * Takes in a note, and gives the ratio it is scaled by, as the builder
   * reads it. A note's own <time-modification> states every ratio around it,
   * nested ones multiplied. A note stating none takes the ratios of the
   * tuplets open around it, and one that opens a tuplet says it by how long it
   * lasts. A note of a two-note tremolo lasts half as long, and
   * the note that stops one lasts as the note that started it. The part
   * reader passes over the counts of some ratios, so any positive count is
   * read here.
   */
  take(
    note: XmlElement,
    at: Fraction,
    written: NoteValue | undefined,
    duration: Fraction | undefined,
  ): Fraction {
    const voice = voiceNamed(child(note, 'voice'))
    const open = this.#open.get(voice) ?? {
      tuplets: [],
      tremolo: undefined,
      end: fraction(0),
      dropped: new DroppedStarts(),
    }
    this.#open.set(voice, open)
    // Below zero where the voice goes back to write a second line. The notes of
    // that line then count once.
    const skipped = subtractFractions(at, open.end)
    hold(open.tuplets, divideFractions(skipped, sharesOf(open.tuplets)))
    open.end = at
    const markers = tupletMarkers(note)
    const starts = markers.filter(isStart)
    const tremolo = twoNoteTremolo(note)
    const inTremolo = tremolo !== undefined
    const tuplet =
      statedRatio(note, inTremolo) ??
      (starts.length > 0 ? firstNoteRatio(written, duration, inTremolo) : undefined) ??
      sharesOf(open.tuplets)
    const halved = tremolo ? multiplyFractions(tuplet, HALF) : tuplet
    const ratio = (tremolo === 'stop' ? open.tremolo : undefined) ?? halved
    open.tremolo = tremolo === 'start' ? ratio : undefined
    open.tuplets.push(...tupletsStarting(note, starts, open.tuplets, written, duration, inTremolo))
    const lasts = child(note, 'grace') ? undefined : noteLength(duration, undefined, written, ratio)
    if (lasts) {
      const drawn = noteLength(undefined, undefined, written, inTremolo ? HALF : fraction(1))
      hold(open.tuplets, drawn ?? divideFractions(lasts, sharesOf(open.tuplets)))
      open.end = addFractions(at, lasts)
    }
    this.#last = { voice: open, markers }
    closeStopped(open, markers)
    return ratio
  }

  /**
   * Takes in a later note of a chord. A tuplet can stop on any note of the
   * chord, and a stop the first note states too closes one tuplet. A tuplet
   * that starts on a later note is not opened.
   */
  takeChordNote(note: XmlElement): void {
    if (!this.#last) return
    const { voice, markers } = this.#last
    const own = tupletMarkers(note).filter(
      (marker) => !markers.some((stated) => sameBracket(stated, marker)),
    )
    for (const marker of own.filter(isStart)) voice.dropped.drop(numberOf(marker))
    closeStopped(voice, own)
  }
}

/** The <tuplet> markers of a note, which can carry more than one <notations>. */
const tupletMarkers = (note: XmlElement): XmlElement[] =>
  children(note, 'notations').flatMap((notations) => children(notations, 'tuplet'))

const isStart = (marker: XmlElement): boolean => attribute(marker, 'type') === 'start'

/** Adds a written length to what the innermost tuplet holds. */
function hold(tuplets: readonly OpenTuplet[], length: Fraction): void {
  const innermost = tuplets.at(-1)
  if (innermost) innermost.holds = addFractions(innermost.holds, length)
}

/** Closes the tuplets that the stops in `markers` end. */
function closeStopped(open: OpenAround, markers: readonly XmlElement[]): void {
  const stopping = markers.filter((marker) => attribute(marker, 'type') === 'stop').map(numberOf)
  open.tuplets = nestStopping(open.tuplets, new Set(stopping))
  for (const number of stopping) {
    if (open.dropped.takes(number, open.tuplets)) continue
    const closed = open.tuplets.pop()
    if (closed) hold(open.tuplets, multiplyFractions(closed.holds, closed.ratio))
  }
}

const numberOf = (marker: XmlElement): string => attribute(marker, 'number') ?? '1'

/** What the tuplets scale a written value by, together. */
const sharesOf = (tuplets: readonly OpenTuplet[]): Fraction =>
  tuplets.map(({ ratio }) => ratio).reduce(multiplyFractions, fraction(1))

const HALF = fraction(1, 2)

/**
 * The ratio a note's <time-modification> states for the tuplets around it. In
 * a two-note tremolo it also holds the 2:1 of the pair, which is taken out.
 */
function statedRatio(note: XmlElement, inTremolo: boolean): Fraction | undefined {
  const ratio = child(note, 'time-modification')
  const count = (name: string) => {
    const stated = ratio && child(ratio, name)
    const value = stated && parseExactDecimal(trimmedText(stated))
    return value && compareFractions(value, fraction(0)) > 0 ? value : undefined
  }
  const actual = count('actual-notes')
  const normal = count('normal-notes')
  if (!actual || !normal) return undefined
  const stated = divideFractions(normal, actual)
  return inTremolo && holdsTremoloShare(actual.num) ? divideFractions(stated, HALF) : stated
}

/**
 * The ratio of a tuplet that states none, from the note it starts on. A
 * two-note tremolo on that note takes half of it.
 */
function firstNoteRatio(
  written: NoteValue | undefined,
  duration: Fraction | undefined,
  inTremolo: boolean,
): Fraction | undefined {
  const implied = impliedTupletRatio(written, duration)
  const ratio = implied && ratioOf(implied.inner, implied.outer)
  return ratio && inTremolo ? divideFractions(ratio, HALF) : ratio
}

/**
 * The tuplets that start on a note, outermost first, each with its own share
 * of the ratio the note states. The shares are read as the part reader reads
 * them. Where it refuses the note, no tuplet starts.
 */
function tupletsStarting(
  note: XmlElement,
  starts: readonly XmlElement[],
  around: readonly OpenTuplet[],
  written: NoteValue | undefined,
  duration: Fraction | undefined,
  inTremolo: boolean,
): OpenTuplet[] {
  if (starts.length === 0) return []
  const levels = unlessRefused(() => {
    const ratio = child(note, 'time-modification')
    const stated = ratio
      ? readCountedRatio(ratio, new ElementReader(note), [])
      : impliedTupletRatio(written, duration)
    if (!stated) return undefined
    const together = !inTremolo
      ? stated
      : ratio
        ? pairTupletRatio(stated, ratio, undefined)
        : withoutTremoloShare(stated)
    return tupletLevels(
      around.map((tuplet) => tuplet.ratio),
      together.inner,
      together.outer,
      starts.map((marker) => ({
        display: {},
        stated: statedTupletRatio(marker, together, []),
        number: numberOf(marker),
        element: marker,
      })),
    ).levels
  })
  return (levels ?? []).map(({ inner, outer, number }) => ({
    ratio: ratioOf(inner, outer),
    counts: quantityLength(inner),
    number,
    startsOn: note,
    holds: fraction(0),
  }))
}

/**
 * The open tuplets once a note states stops of the numbers in `stopping`. Of
 * the tuplets that start on one note, the innermost holds what they all hold.
 */
function nestStopping(open: readonly OpenTuplet[], stopping: ReadonlySet<string>): OpenTuplet[] {
  const last = open.at(-1)
  if (!last) return []
  const around = open.filter((one) => one !== last && one.startsOn === last.startsOn)
  const { holds } = last
  last.holds = fraction(0)
  const nested = nestedByStops({ around, innermost: last }, stopping, holds)
  nested.innermost.holds = holds
  return [...open.slice(0, -around.length - 1), ...nested.around, nested.innermost]
}

/**
 * Which end of a two-note tremolo a note is, where it is one. A note can
 * carry more than one <notations> and <ornaments>, so all are searched. The
 * first marker counts, as the part reader reads it.
 */
function twoNoteTremolo(note: XmlElement): 'start' | 'stop' | undefined {
  const marker = children(note, 'notations')
    .flatMap((notations) => children(notations, 'ornaments'))
    .flatMap((ornaments) => children(ornaments, 'tremolo'))
    .find(endsTwoNoteTremolo)
  return marker && (attribute(marker, 'type') === 'start' ? 'start' : 'stop')
}
