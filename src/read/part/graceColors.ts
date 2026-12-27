// The color of a grace group. MusicXML states a color on each note, and MNX
// states one on the group, for everything in it.

import type { GraceGroup, SequenceItem } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import type { ReportContext, WarningCollector } from '../shared/collector.js'
import { readColor } from '../shared/color.js'
import type { PartCollector, PartMeasure } from './partCollector.js'
import { attributeLoss } from '../shared/unrepresentable.js'
import type { PartContext, ReadingContext } from '../shared/readingContext.js'

interface NoteColor {
  readonly color: string | undefined
  readonly context: ReportContext
  readonly element: XmlElement
}

/** The colors of a part's grace notes, settled for their groups once the part is read. */
export class GraceColors implements PartCollector {
  /** The colors of the notes of each grace event, by the event's id. */
  readonly #byEvent = new Map<string, NoteColor[]>()
  /** The color each group is drawn in, where its notes share one. */
  readonly #shared = new Map<GraceGroup, string>()

  /** Records the color of a note of the grace event `event`, or that it states none. */
  take(event: string, element: XmlElement, context: ReadingContext): void {
    const color = readColor(element, context)?.toLowerCase()
    const notes = this.#byEvent.get(event) ?? []
    notes.push({ color, context: context.location, element })
    this.#byEvent.set(event, notes)
  }

  finish(measures: readonly PartMeasure[], { warnings }: PartContext): void {
    if (this.#byEvent.size === 0) return
    for (const { measure } of measures) {
      for (const { content } of measure.sequences) this.#settle(content, warnings)
    }
  }

  /** The color a group is drawn in, once the part is read. */
  colorOf(group: GraceGroup): string | undefined {
    return this.#shared.get(group)
  }

  #settle(items: readonly SequenceItem[], warnings: WarningCollector): void {
    for (const item of items) {
      if (item.kind === 'grace') this.#color(item, warnings)
      else if (item.kind === 'tuplet') this.#settle(item.content, warnings)
    }
  }

  #color(group: GraceGroup, warnings: WarningCollector): void {
    const notes = group.content.flatMap(({ id }) => this.#byEvent.get(id) ?? [])
    const shared = notes[0]?.color
    if (notes.every(({ color }) => color === shared)) {
      if (shared !== undefined) this.#shared.set(group, shared)
      return
    }
    const loss = attributeLoss('note', 'color')
    for (const { color, context, element } of notes) {
      if (color === undefined) continue
      warnings.add(
        loss.code,
        'The "color" of a grace note is not carried over, because MNX states one color for a ' +
          'group of grace notes and the notes of this group do not share one.',
        context,
        element,
        'color',
      )
    }
  }
}
