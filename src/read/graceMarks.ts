// Which note a dynamic written on a note is on, where grace notes stand at its
// position. Grace notes take none of the measure's time, so the position alone
// does not tell them from the note they ornament.

import type { Dynamic, MeasureText } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { children } from '../xml/tree.js'

type Mark = Pick<Dynamic | MeasureText, 'graceIndex'>

/**
 * Gives each mark on a note its grace index. The index counts back from the
 * note the grace notes ornament, which is 0, so it is known only once the last
 * of them is read. It is left out where no grace note comes before the note.
 */
export class GraceMarks {
  // The marks on the grace notes read since the last note that is not one.
  #run: Mark[] = []
  #index: number | undefined

  /** Takes the next note of the measure and the marks it carries. */
  add(note: XmlElement, marks: readonly Mark[]): void {
    // A note of a chord is where the chord is.
    if (children(note, 'chord').length === 0) {
      if (children(note, 'grace').length > 0) {
        for (const mark of this.#run) mark.graceIndex = (mark.graceIndex ?? 0) + 1
        this.#index = 1
      } else {
        this.#run = []
        this.#index = this.#index === 1 ? 0 : undefined
      }
    }
    if (this.#index === undefined) return
    for (const mark of marks) mark.graceIndex = this.#index
    if (this.#index === 1) this.#run.push(...marks)
  }

  /** The cursor moved, so the next note is not the one the grace notes ornament. */
  move(): void {
    this.#run = []
    this.#index = undefined
  }
}
