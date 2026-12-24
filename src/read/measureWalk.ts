// The cursor through a measure, walked ahead of the reader to find where the
// measure's statements stand in time, and where a pickup ends. The cursor moves by the rules the
// measure builder's does. The part reader reports or refuses whatever is
// broken, so nothing here reports anything, and a value it cannot read counts
// as nothing.

import { unlessRefused } from '../errors.js'
import {
  addFractions,
  compareFractions,
  divideFractions,
  fraction,
  multiplyFractions,
  negate,
} from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { TimeSignature } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, child, children, peeking, trimmedText } from '../xml/tree.js'
import { ASSUMED_DIVISIONS, lengthOfDuration, readDivisions } from './divisions.js'
import { noteLength } from './duration.js'
import { endsTwoNoteTremolo } from './eventNotations.js'
import { voiceNamed } from './noteStatement.js'
import { parseExactDecimal } from './numbers.js'
import { lengthOfTime } from './partSignatures.js'
import type { PlacedAttributes } from './partTransposition.js'
import { writtenValueOf } from './writtenValues.js'

/**
 * Walks the children of a measure that opens in `divisions`, and gives the
 * divisions it ends in. `reach` takes each child with where the cursor stands
 * before and after it. A chord member moves no cursor and is passed over.
 * `measureLasts` gives how long a rest marked as the measure's lasts, asked
 * where such a rest is reached.
 */
export function walkMeasure(
  measure: XmlElement,
  divisions: Fraction,
  measureLasts: () => Fraction | undefined,
  reach: (found: XmlElement, from: Fraction, to: Fraction) => void,
): Fraction {
  let inForce = divisions
  let cursor = fraction(0)
  const tuplets = new OpenRatios()
  const durationOf = (found: XmlElement) => {
    const duration = child(found, 'duration')
    return duration && unlessRefused(() => lengthOfDuration(duration, inForce, []))
  }
  // A grace note takes none of the measure's time, whatever it states. A
  // note stating no <duration> lasts its written value as its ratio scales
  // it, except a rest marked as the measure's, which lasts the measure where
  // a time signature says how long that is.
  const lasts = (note: XmlElement) => {
    const ratio = tuplets.take(note)
    if (child(note, 'grace')) return fraction(0)
    const rest = child(note, 'rest')
    const length = noteLength(
      durationOf(note),
      rest && attribute(rest, 'measure') === 'yes' ? measureLasts() : undefined,
      unlessRefused(() => writtenValueOf(child(note, 'type'), children(note, 'dot').length, [])),
      ratio,
    )
    return length ?? fraction(0)
  }

  for (const found of measure.children) {
    let from = cursor
    if (found.name === 'forward' || found.name === 'backup') {
      const by = durationOf(found) ?? fraction(0)
      cursor = addFractions(cursor, found.name === 'forward' ? by : negate(by))
    } else if (found.name === 'note') {
      if (child(found, 'chord')) continue
      // Written out, a note before the measure start stands at the start.
      if (compareFractions(cursor, fraction(0)) < 0) from = fraction(0)
      cursor = addFractions(from, lasts(found))
    } else if (found.name === 'attributes') {
      inForce = divisionsAfter(found, inForce)
    }
    reach(found, from, cursor)
  }
  return inForce
}

/** Whether an <attributes> can change the transposition the notes follow. */
function canTranspose(attributes: XmlElement): boolean {
  return attributes.children.some(({ name }) => name === 'transpose' || name === 'staves')
}

/**
 * Every <attributes> of a part that can change its transposition, by measure,
 * in document order. `times` is
 * the time signature each measure is read in.
 */
export function placeAttributes(
  part: XmlElement,
  times: readonly (TimeSignature | undefined)[],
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
      divisions = walkMeasure(measure, divisions, measureLasts, (found, from, to) => {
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
 * How long each measure of the score with a time signature in force lasts. A
 * pickup lasts as long as its longest part, and any other its time signature.
 * An implicit measure is read as a pickup, whichever part states it.
 */
export function meteredLengths(parts: readonly TimedPart[]): (Fraction | undefined)[] {
  return peeking(() => {
    const measured = parts.map(({ element, times }) => ({
      measures: children(element, 'measure'),
      times,
    }))
    const pickups = new Set(
      measured.flatMap(({ measures }) =>
        measures.flatMap((measure, index) =>
          attribute(measure, 'implicit') === 'yes' ? [index] : [],
        ),
      ),
    )
    const lengths: (Fraction | undefined)[] = []
    for (const { measures, times } of measured) {
      let divisions = ASSUMED_DIVISIONS
      measures.forEach((measure, index) => {
        const time = times[index]
        let lasts = time && lengthOfTime(time)
        if (pickups.has(index)) {
          let furthest = fraction(0)
          const signature = lasts
          divisions = walkMeasure(
            measure,
            divisions,
            () => signature,
            (_found, _from, to) => {
              if (compareFractions(to, furthest) > 0) furthest = to
            },
          )
          // The cursor can run on over a rest that writes the measure again.
          if (lasts && compareFractions(furthest, lasts) < 0) lasts = furthest
        } else {
          divisions = children(measure, 'attributes').reduce(divisionsAfterEach, divisions)
        }
        const longest = lengths[index]
        lengths[index] = lasts && longest && compareFractions(longest, lasts) > 0 ? longest : lasts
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

/** The ratios of the tuplets open in each voice, which scale a note that states none. */
class OpenRatios {
  readonly #open = new Map<string | undefined, Fraction[]>()

  /**
   * Takes in a note, and gives the ratio it is scaled by. A note's own
   * <time-modification> states every ratio around it, nested ones and a
   * two-note tremolo's multiplied. A note stating none takes the ratio of the
   * note that opened the tuplet around it, and in a two-note tremolo half of
   * its written value, as the builder reads it. The part reader passes over
   * the counts of some ratios, so any positive count is read here.
   */
  take(note: XmlElement): Fraction {
    const voice = voiceNamed(child(note, 'voice'))
    const open = this.#open.get(voice) ?? []
    const ratio =
      statedRatio(note) ??
      multiplyFractions(
        open.at(-1) ?? fraction(1),
        inTwoNoteTremolo(note) ? fraction(1, 2) : fraction(1),
      )
    for (const notations of children(note, 'notations')) {
      for (const tuplet of children(notations, 'tuplet')) {
        if (attribute(tuplet, 'type') === 'start') open.push(ratio)
        else open.pop()
      }
    }
    this.#open.set(voice, open)
    return ratio
  }
}

function statedRatio(note: XmlElement): Fraction | undefined {
  const ratio = child(note, 'time-modification')
  const count = (name: string) => {
    const stated = ratio && child(ratio, name)
    const value = stated && parseExactDecimal(trimmedText(stated))
    return value && compareFractions(value, fraction(0)) > 0 ? value : undefined
  }
  const actual = count('actual-notes')
  const normal = count('normal-notes')
  return actual && normal && divideFractions(normal, actual)
}

/**
 * Whether a note starts or stops a two-note tremolo. A note can carry more
 * than one <notations> and <ornaments>, so all are searched.
 */
function inTwoNoteTremolo(note: XmlElement): boolean {
  return children(note, 'notations').some((notations) =>
    children(notations, 'ornaments').some((ornaments) =>
      children(ornaments, 'tremolo').some(endsTwoNoteTremolo),
    ),
  )
}
