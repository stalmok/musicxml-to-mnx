// The cursor through a measure, walked ahead of the reader to find where the
// measure's statements stand in time, and where a measure and a pickup end. The
// cursor moves by the rules the measure builder's does. The part reader reports
// or refuses whatever is broken, so nothing here reports anything, and a value
// it cannot read counts as nothing.

import { unlessRefused } from '../../errors.js'
import { addFractions, compareFractions, fraction, isZero, negate } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, child, children, peeking } from '../../xml/tree.js'
import { ASSUMED_DIVISIONS, lengthOfDuration, readDivisions } from '../part/divisions.js'
import { later } from '../shared/places.js'
import type { MeasureEnds } from '../shared/places.js'
import type { PlacedAttributes } from '../part/partTransposition.js'
import { RepeatedRests } from '../measure/repeatedRests.js'
import { writtenValueOf } from '../notes/writtenValues.js'

/**
 * Walks the children of a measure that opens in `divisions`, and gives the
 * divisions it ends in. `reach` takes each child with where the cursor stands
 * before and after it, and how far the measure has run. A chord member moves no
 * cursor and is passed over.
 */
export function walkMeasure(
  measure: XmlElement,
  divisions: Fraction,
  reach: (found: XmlElement, from: Fraction, to: Fraction, furthest: Fraction) => void,
): Fraction {
  let inForce = divisions
  let cursor = fraction(0)
  let furthest = fraction(0)
  const repeatedRests = new RepeatedRests(measure)
  const durationOf = (found: XmlElement) => {
    const duration = child(found, 'duration')
    return duration && unlessRefused(() => lengthOfDuration(duration, inForce, []))
  }

  for (const found of measure.children) {
    let from = cursor
    let grows = false
    if (found.name === 'forward' || found.name === 'backup') {
      const by = durationOf(found) ?? fraction(0)
      cursor = addFractions(cursor, found.name === 'forward' ? by : negate(by))
      grows = true
    } else if (found.name === 'note') {
      if (child(found, 'chord')) continue
      // Written out, a note before the measure start stands at the start.
      if (compareFractions(cursor, fraction(0)) < 0) from = fraction(0)
      const duration = durationOf(found)
      const written = unlessRefused(() =>
        writtenValueOf(child(found, 'type'), children(found, 'dot').length, []),
      )
      const repeats = repeatedRests.take(found, from, duration, written)
      // A grace note takes none of the measure's time, whatever it states.
      const lasts = (child(found, 'grace') ? undefined : duration) ?? fraction(0)
      cursor = addFractions(from, lasts)
      // The rest that repeats the rests before it moves the cursor, and the
      // measure does not grow by it.
      grows = !repeats && !isZero(lasts)
    } else if (found.name === 'attributes') {
      inForce = divisionsAfter(found, inForce)
    }
    if (grows && compareFractions(cursor, furthest) > 0) furthest = cursor
    reach(found, from, cursor, furthest)
  }
  return inForce
}

/**
 * Where a measure that opens in `divisions` ends. The score's time signature puts
 * its barline at `barline`, if one is in force.
 */
export function measureEnds(
  measure: XmlElement,
  divisions: Fraction | undefined,
  barline: Fraction | undefined,
): MeasureEnds {
  return peeking(() => {
    let music = fraction(0)
    let source = fraction(0)
    walkMeasure(measure, divisions ?? ASSUMED_DIVISIONS, (found, from, to, furthest) => {
      // The measure does not grow by a rest that repeats the rests before it.
      if (compareFractions(to, furthest) > 0) return
      // A grace note takes no time, so it makes no measure longer.
      const sounds = found.name === 'note' && !child(found, 'rest') && !child(found, 'grace')
      const inMeasure = !barline || sounds || compareFractions(to, barline) <= 0
      music = later(music, inMeasure ? to : barline)
      if (inMeasure || compareFractions(from, barline) < 0) source = later(source, to)
    })
    return { music, source: later(source, music) }
  })
}

/** Whether an <attributes> can change the transposition the notes follow. */
function canTranspose(attributes: XmlElement): boolean {
  return attributes.children.some(({ name }) => name === 'transpose' || name === 'staves')
}

/**
 * Every <attributes> of a part that can change its transposition, by measure,
 * in document order.
 */
export function placeAttributes(part: XmlElement): PlacedAttributes[][] {
  return peeking(() => {
    let divisions = ASSUMED_DIVISIONS
    return children(part, 'measure').map((measure) => {
      const attributes = children(measure, 'attributes')
      if (!attributes.some(canTranspose)) {
        divisions = attributes.reduce(divisionsAfterEach, divisions)
        return []
      }
      const placed: PlacedAttributes[] = []
      let before: XmlElement[] = []
      let keys: XmlElement[] = []
      divisions = walkMeasure(measure, divisions, (found, from, to) => {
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

/**
 * How long each pickup of the score lasts, by its measure: as far as the notes
 * of its longest part run. An implicit measure is read as a pickup, whichever
 * part states it.
 */
export function pickupLengths(parts: readonly XmlElement[]): Map<number, Fraction> {
  return peeking(() => {
    const measured = parts.map((part) => children(part, 'measure'))
    const lengths = new Map<number, Fraction>()
    for (const measures of measured) {
      measures.forEach((measure, index) => {
        if (attribute(measure, 'implicit') === 'yes') lengths.set(index, fraction(0))
      })
    }
    for (const measures of measured) {
      let divisions = ASSUMED_DIVISIONS
      measures.forEach((measure, index) => {
        let longest = lengths.get(index)
        if (longest === undefined) {
          divisions = children(measure, 'attributes').reduce(divisionsAfterEach, divisions)
          return
        }
        divisions = walkMeasure(measure, divisions, (_found, _from, _to, furthest) => {
          if (longest && compareFractions(furthest, longest) > 0) longest = furthest
        })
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
