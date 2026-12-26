// The rest that writes the first measure of a multi-measure rest a second
// time. The measure builder and the walk ahead of it both ask here, so both
// give the measure the same length.

import { addFractions, compareFractions, fraction, isZero } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { NoteValue } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, child, descendants, peeking } from '../xml/tree.js'
import { noteLength } from './duration.js'
import { endsTwoNoteTremolo } from './eventNotations.js'
import { voiceNamed } from './noteStatement.js'
import { opensMultimeasureRest, soundingVoices } from './readAhead.js'
import { statesSlurEnd } from './tiesAndSlurs.js'

export class RepeatedRests {
  /** The voices that cannot rest the measure twice, once that is known. */
  readonly #ruledOut: Set<string | undefined>
  readonly #opensMultimeasureRest: boolean
  /** Where the rests a voice writes one after another from the measure start end. */
  readonly #restedTo = new Map<string | undefined, Fraction>()

  constructor(measure: XmlElement) {
    this.#opensMultimeasureRest = opensMultimeasureRest(measure)
    this.#ruledOut = new Set(this.#opensMultimeasureRest ? soundingVoices(measure) : [])
  }

  /**
   * Takes in the next rest of the measure, written at `at`, and says whether
   * it writes its voice's measure a second time, in a measure that opens a
   * multi-measure rest. Some exporters write that measure twice over: rests
   * lasting the measure, then one rest with no <type> lasting as long again.
   * The voice sounds no note in the measure, and each rest before states its
   * <type>. Such a rest moves the cursor, but the measure does not grow by it.
   */
  take(
    note: XmlElement,
    at: Fraction,
    duration: Fraction | undefined,
    written: NoteValue | undefined,
  ): boolean {
    return this.#opensMultimeasureRest && peeking(() => this.#take(note, at, duration, written))
  }

  #take(
    note: XmlElement,
    at: Fraction,
    duration: Fraction | undefined,
    written: NoteValue | undefined,
  ): boolean {
    const voice = voiceNamed(child(note, 'voice'))
    if (this.#ruledOut.has(voice)) return false
    const restedTo = this.#restedTo.get(voice)
    const length = noteLength(duration, undefined, written, fraction(1))

    if (child(note, 'grace') || !length || fillsAsWritten(note)) {
      this.#ruledOut.add(voice)
      return false
    }
    if (!written) {
      const repeats =
        restedTo !== undefined &&
        compareFractions(restedTo, length) === 0 &&
        compareFractions(at, length) === 0
      if (!repeats) this.#ruledOut.add(voice)
      return repeats
    }
    const follows = isZero(at) || (restedTo !== undefined && compareFractions(at, restedTo) === 0)
    if (follows && !isScaled(note)) this.#restedTo.set(voice, addFractions(at, length))
    else this.#restedTo.delete(voice)
    return false
  }
}

/**
 * Whether a rest that states its <type> is the measure's rest as it stands.
 * A rest written over it is dropped as one over a measure rest.
 */
function fillsAsWritten(note: XmlElement): boolean {
  const rest = child(note, 'rest')
  const marked = rest !== undefined && attribute(rest, 'measure') === 'yes'
  return marked && (!child(note, 'duration') || statesSlurEnd(note))
}

/** Whether a tuplet or a two-note tremolo scales a rest. */
function isScaled(note: XmlElement): boolean {
  return [...descendants(note)].some(
    (found) =>
      found.name === 'time-modification' ||
      found.name === 'tuplet' ||
      (found.name === 'tremolo' && endsTwoNoteTremolo(found)),
  )
}
