// Which note a mark is on, where grace notes stand at its position. Grace notes
// take none of the measure's time, so the position alone does not tell them from
// the note they ornament.

import type { XmlElement } from '../xml/parse.js'
import { child, children, peeking, trimmedText } from '../xml/tree.js'

/** A mark among grace notes, by the index MNX counts them with. See SpanStop. */
export interface GracedMark {
  graceIndex?: number
}

/**
 * Gives each mark among grace notes its grace index. The index counts back from the
 * note the grace notes ornament, which is 0, so it is known only once the last
 * of them is read. It is left out where no grace note comes before the note.
 */
export class GraceMarks {
  // The marks among the grace notes read since the last note that is not one.
  #run: GracedMark[] = []
  // The staves of those grace notes.
  readonly #staves = new Set<number>()
  #index: number | undefined

  /** Takes the next note of the measure and the marks it carries. */
  add(note: XmlElement, marks: readonly GracedMark[]): void {
    // A note of a chord is where the chord is.
    if (children(note, 'chord').length === 0) {
      if (children(note, 'grace').length > 0) {
        for (const mark of this.#run) mark.graceIndex = (mark.graceIndex ?? 0) + 1
        this.#staves.add(staffOf(note))
        this.#index = 1
      } else {
        this.#endRun()
        this.#index = this.#index === 1 ? 0 : undefined
      }
    }
    if (this.#index === undefined) return
    for (const mark of marks) mark.graceIndex = this.#index
    if (this.#index === 1) this.#run.push(...marks)
  }

  /**
   * Takes the marks a direction starts at the cursor, before the note written
   * after it. One for a staff with none of the grace notes is not among them.
   */
  addBeforeNext(marks: readonly GracedMark[], staff: number | undefined): void {
    if (staff === undefined ? this.#staves.size === 0 : !this.#staves.has(staff)) return
    for (const mark of marks) mark.graceIndex = 0
    this.#run.push(...marks)
  }

  /** The cursor moved, so the next note is not the one the grace notes ornament. */
  move(): void {
    this.#endRun()
    this.#index = undefined
  }

  #endRun(): void {
    this.#run = []
    this.#staves.clear()
  }
}

/** The staff a note is on, which is the first where it names none. */
function staffOf(note: XmlElement): number {
  return peeking(() => {
    const staff = child(note, 'staff')
    return staff ? Number(trimmedText(staff)) : 1
  })
}
