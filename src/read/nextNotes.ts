// Which ties end on the next event of their sequence. Asked of the parts as
// they are written, because a part that is split by instrument holds events
// next to each other that the source part does not.

import type { Measure, SequenceItem, TieTarget } from '../model/score.js'

/** The voice of a note's sequence, and how many events the voice wrote before the note's. */
interface EventPlace {
  readonly voice: string | undefined
  readonly eventsBefore: number
}

/**
 * Marks each tie of a part that ends in the event directly after its own, in
 * one voice. A rest and a grace note are events, and silence is not.
 */
export function markNextNotes(measures: readonly Measure[]): void {
  const places = new Map<string, EventPlace>()
  const tying: { note: TieTarget; place: EventPlace }[] = []
  const counts = new Map<string | undefined, number>()
  const count = (voice: string | undefined): EventPlace => {
    const eventsBefore = counts.get(voice) ?? 0
    counts.set(voice, eventsBefore + 1)
    return { voice, eventsBefore }
  }
  const walk = (items: readonly SequenceItem[], voice: string | undefined): void => {
    for (const item of items) {
      if (item.kind === 'space') continue
      if (item.kind !== 'event') {
        walk(item.content, voice)
        continue
      }
      const place = count(voice)
      if (item.body.kind === 'rest') continue
      for (const note of [...item.body.notes, ...item.body.kitNotes]) {
        places.set(note.id, place)
        if (note.ties.length > 0) tying.push({ note, place })
      }
    }
  }
  for (const { sequences } of measures) {
    for (const { voice, content, fullMeasure } of sequences) {
      if (fullMeasure) count(voice)
      walk(content, voice)
    }
  }

  for (const { note, place } of tying) {
    note.ties = note.ties.map((tie) => {
      if (tie.kind !== 'target') return tie
      const end = places.get(tie.target)
      const follows = end?.voice === place.voice && end?.eventsBefore === place.eventsBefore + 1
      return follows ? { ...tie, nextNote: true } : tie
    })
  }
}
