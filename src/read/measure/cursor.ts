// MusicXML's cursor through one measure. Notes advance it, <backup> rewinds it
// so another voice can be written over the same span, and <forward> skips
// ahead.

import { addFractions, compareFractions, fraction, subtractFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { XmlElement } from '../../xml/parse.js'
import { backedUpOverRest } from '../shared/earlyRests.js'
import type { ReadingContext } from '../shared/readingContext.js'

const earlier = (one: Fraction, other: Fraction): Fraction =>
  compareFractions(one, other) < 0 ? one : other

export class MeasureCursor {
  #at: Fraction = fraction(0)
  /**
   * The furthest the cursor has run in the measure, over notes, rests filling
   * the measure and <forward> alike: a <forward> is how MusicXML writes
   * silence it draws nothing for.
   */
  #furthest: Fraction = fraction(0)
  /**
   * The <backup> that carried the cursor before the measure start, held until
   * something is written out there or a <forward> brings the cursor back.
   */
  #reached: { context: ReadingContext; backup: XmlElement } | undefined
  /**
   * How long the early rest written last lasts, until something else is written
   * or a <backup> counts back by the value it is drawn as.
   */
  #earlyRest: Fraction | undefined
  /** The barline of the measure, where a rest that fills the measure runs past it. */
  #barline: Fraction | undefined

  /** Where the cursor stands, before the measure start where a <backup> took it there. */
  at(): Fraction {
    return this.#at
  }

  /**
   * Where the cursor has reached, from the start of the measure. A <backup>
   * that carried it before the start reads as the start, since nothing sounds
   * before a measure begins; the cursor itself is left where the source put
   * it, because a <forward> can still bring it back.
   */
  position(): Fraction {
    return compareFractions(this.#at, fraction(0)) < 0 ? fraction(0) : this.#at
  }

  /** The furthest the cursor has run in the measure. */
  furthest(): Fraction {
    return this.#furthest
  }

  /**
   * Where a mark written at the cursor stands, or one drawn `offset` from it. A
   * rest that fills the measure ends at the barline, however long the source
   * draws it. A mark after it stands no later than the barline, and an offset past
   * the end of the source's measure is counted from there.
   */
  markedAt(offset = fraction(0)): Fraction {
    const at = addFractions(this.position(), offset)
    if (!this.#barline) return at
    const past = subtractFractions(at, this.#furthest)
    return compareFractions(past, fraction(0)) > 0
      ? addFractions(this.#barline, past)
      : earlier(at, this.#barline)
  }

  /** Where the music of the measure ends, which is its barline at the latest after such a rest. */
  end(): Fraction {
    return this.#barline ? earlier(this.#furthest, this.#barline) : this.#furthest
  }

  /** Takes in that the rest just written fills the measure and runs past its `barline`. */
  endRestAt(barline: Fraction): void {
    this.#barline = barline
  }

  /**
   * Moves the cursor, as <backup> and <forward> do.
   *
   * A <backup> reaching past the start of the measure is how exporters return
   * to the start of a measure a voice has not filled: the source backs up by
   * the whole measure's length whatever that voice wrote. Whatever is written
   * out there is written at the start instead.
   *
   * The cursor itself is left where the source put it, because a <forward>
   * can bring it back: sources write the pair to reach a point they draw at
   * the measure start. Taking the cursor to the start on the <backup> alone
   * would put everything after the <forward> that much later. The
   * <backup> that reached out is held rather than reported, so that a reach
   * a <forward> cancels is not reported and a reach several
   * <forward>s cancel is reported once.
   */
  shift(by: Fraction, context: ReadingContext, moved: XmlElement): void {
    this.advance(by)
    if (this.#earlyRest) {
      const at = backedUpOverRest(this.#at, this.#earlyRest)
      if (at !== this.#at) this.#earlyRest = undefined
      this.#at = at
    }
    if (compareFractions(this.#at, fraction(0)) >= 0) {
      this.#reached = undefined
      return
    }
    this.#reached ??= { context, backup: moved }
  }

  /**
   * The cursor where something is about to be written, and where it then
   * stays: writing at the measure start settles what a <backup> reaching
   * past it meant, and no later <forward> can take that back. The reach is
   * reported here.
   */
  writeAt(): void {
    this.#earlyRest = undefined
    if (compareFractions(this.#at, fraction(0)) >= 0) return

    const reached = this.#reached
    /* v8 ignore next -- only shift() takes the cursor before the start, and it records the reach. */
    if (reached) {
      reached.context.report(
        'inconsistent:backup',
        'A <backup> reaches back further than the measure has run, and the music written ' +
          'out there is written at the start of the measure instead.',
        reached.backup,
      )
    }
    this.#reached = undefined
    this.#at = fraction(0)
  }

  /** Takes in that the rest just written is an early rest, and how long it lasts. */
  followEarlyRest(lasts: Fraction): void {
    this.#earlyRest = lasts
  }

  advance(by: Fraction): void {
    this.moveTo(addFractions(this.#at, by))
  }

  moveTo(position: Fraction): void {
    this.#at = position
    if (compareFractions(position, this.#furthest) > 0) this.#furthest = position
  }

  /** Moves the cursor on without the measure growing by it. */
  skip(by: Fraction): void {
    this.#at = addFractions(this.#at, by)
  }
}
