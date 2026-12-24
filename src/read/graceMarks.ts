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
 * The index of a mark written before all the grace notes at its position, until
 * settleGraceIndex. It tells the mark from one written where none stand. MNX states
 * both with no index.
 */
export const BEFORE_GRACE_NOTES = Infinity

/** Leaves out the index of a mark written before all the grace notes, as MNX states it. */
export function settleGraceIndex(mark: GracedMark): void {
  if (mark.graceIndex === BEFORE_GRACE_NOTES) delete mark.graceIndex
}

/**
 * Whether two marks at one position can be on the same note. A mark with no grace
 * index is written where its voice has no grace notes, so it can be one that another
 * voice writes anywhere among its own.
 */
export function canShareNote(one: GracedMark, other: GracedMark): boolean {
  return (
    one.graceIndex === undefined ||
    other.graceIndex === undefined ||
    one.graceIndex === other.graceIndex
  )
}

/** Gives a mark with no grace index the one of the same mark in another voice. */
export function takeGraceIndex(mark: GracedMark, same: GracedMark): void {
  if (mark.graceIndex === undefined && same.graceIndex !== undefined) {
    mark.graceIndex = same.graceIndex
  }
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
  // The marks written since that note with no grace note of their staff before them.
  #waiting: { marks: readonly GracedMark[]; staff: number | undefined }[] = []
  #index: number | undefined
  #written = 0

  /** How many grace notes are written since the last note that is not one. */
  get written(): number {
    return this.#written
  }

  /** Takes the next note of the measure and the marks it carries. */
  add(note: XmlElement, marks: readonly GracedMark[]): void {
    // A note of a chord is where the chord is.
    if (children(note, 'chord').length === 0) {
      if (children(note, 'grace').length > 0) {
        for (const mark of this.#run) mark.graceIndex = (mark.graceIndex ?? 0) + 1
        this.#standBefore(staffOf(note))
        this.#written += 1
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
    if (staff === undefined ? this.#staves.size === 0 : !this.#staves.has(staff)) {
      this.#waiting.push({ marks, staff })
      return
    }
    for (const mark of marks) mark.graceIndex = 0
    this.#run.push(...marks)
  }

  /** The cursor moved, so the next note is not the one the grace notes ornament. */
  move(): void {
    this.#endRun()
    this.#index = undefined
  }

  /** Notes a grace note on a staff, which the marks waiting for one stand before. */
  #standBefore(staff: number): void {
    this.#staves.add(staff)
    this.#waiting = this.#waiting.filter((waiting) => {
      if (waiting.staff !== undefined && waiting.staff !== staff) return true
      for (const mark of waiting.marks) mark.graceIndex = BEFORE_GRACE_NOTES
      return false
    })
  }

  #endRun(): void {
    this.#run = []
    this.#waiting = []
    this.#staves.clear()
    this.#written = 0
  }
}

/** The staff a note is on, which is the first where it names none. */
function staffOf(note: XmlElement): number {
  return peeking(() => {
    const staff = child(note, 'staff')
    return staff ? Number(trimmedText(staff)) : 1
  })
}
