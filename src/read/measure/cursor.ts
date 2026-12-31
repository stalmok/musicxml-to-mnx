// MusicXML's cursor through one measure. Notes advance it, <backup> rewinds it
// so another voice can be written over the same span, and <forward> skips
// ahead.

import { addFractions, compareFractions, fraction, subtractFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { XmlElement } from '../../xml/parse.js'
import type { ReadingContext } from '../shared/readingContext.js'

const earlier = (one: Fraction, other: Fraction): Fraction =>
  compareFractions(one, other) < 0 ? one : other
const later = (one: Fraction, other: Fraction): Fraction =>
  compareFractions(one, other) > 0 ? one : other

export class MeasureCursor {
  #at: Fraction = fraction(0)
  /**
   * The furthest the cursor has run in the measure, over notes, rests filling
   * the measure and <forward> alike: a <forward> is how MusicXML writes
   * silence it draws nothing for.
   */
  #furthest: Fraction = fraction(0)
  /** Where the last of the notes ends. Rests and <forward>s do not count. */
  #notesEnd: Fraction = fraction(0)
  /**
   * The <backup> that carried the cursor before the measure start, held until
   * something is written out there or a <forward> brings the cursor back.
   */
  #reached: { context: ReadingContext; backup: XmlElement } | undefined
  /** Where the score's time signature puts the barline, if one is in force. */
  readonly #barline: Fraction | undefined

  constructor(barline: Fraction | undefined) {
    this.#barline = barline
  }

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
   * mark stands no later than the end of the measure, and an offset past the end
   * of the source's measure is counted from there.
   */
  markedAt(offset = fraction(0)): Fraction {
    const at = addFractions(this.position(), offset)
    // A rest that is skipped can take the cursor further than the measure runs.
    const past = subtractFractions(at, later(this.#furthest, this.position()))
    return compareFractions(past, fraction(0)) > 0
      ? addFractions(this.end(), past)
      : earlier(at, this.end())
  }

  /**
   * Where the music of the measure ends. A rest or a <forward> past the barline
   * ends at the barline, however long the source makes it. Only notes make a
   * measure longer than its time signature.
   */
  end(): Fraction {
    return this.#barline
      ? earlier(this.#furthest, later(this.#barline, this.#notesEnd))
      : this.#furthest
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

  advance(by: Fraction): void {
    this.moveTo(addFractions(this.#at, by))
  }

  moveTo(position: Fraction): void {
    this.#at = position
    if (compareFractions(position, this.#furthest) > 0) this.#furthest = position
  }

  /** Moves the cursor to the end of a note. */
  moveToNoteEnd(position: Fraction): void {
    this.moveTo(position)
    this.#notesEnd = later(this.#notesEnd, position)
  }

  /** Moves the cursor on without the measure growing by it. */
  skip(by: Fraction): void {
    this.#at = addFractions(this.#at, by)
  }
}
