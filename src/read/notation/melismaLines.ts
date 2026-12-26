// The melisma lines of a part, from the syllable each starts at to the last
// event it runs under.
//
// A chord is one event, and each of its notes can state an <extend>. What one
// of them means can depend on a syllable another one sings, which can be read
// later. So the notes of an event are settled together: each statement read
// settles all of them again, from where the line before the event stood. What
// they lose is reported once no note of the event can change it.

import type { XmlElement } from '../../xml/parse.js'
import type { ReadLyricExtender } from '../shared/unfinished.js'

/** A line, and where it stood once an event was read. */
interface LineBefore {
  readonly line: ReadLyricExtender
  readonly target: string | undefined
  readonly stopped: boolean
}

/** An <extend> that starts no line. */
interface Extension {
  readonly note: XmlElement
  readonly stops: boolean
  /** Whether it stands after a syllable on the note that sings it. */
  readonly afterSyllable: boolean
  /** Whether the note sings the event's syllable after it, and none before it. */
  aheadOfSyllable: boolean
  readonly reportUnclosed: () => void
}

/** What the notes of the last event of a verse state, and what that comes to. */
interface VerseEvent {
  readonly event: string
  /** The line open before the event. */
  readonly before: LineBefore | undefined
  /** The notes that sing a syllable. */
  readonly singers: Set<XmlElement>
  readonly extensions: Extension[]
  /** Whether a syllable is converted, which ends the line before it. */
  sings: boolean
  /** The line the syllable starts. */
  started: ReadLyricExtender | undefined
  /** The line open after the event, and whether it has stopped. */
  open: ReadLyricExtender | undefined
  stopped: boolean
  /** The extensions that reach no line. */
  unclosed: readonly Extension[]
}

/**
 * The melisma lines of a part, by voice and verse line. A line stays open once
 * a lyric stops it, so another note of the same chord can stop it again.
 */
export class MelismaLines {
  readonly #verses = new Map<string, VerseEvent>()

  /**
   * Takes the syllable a note sings in a verse. `converted` is false for one
   * that differs from the syllable another lyric of the event states.
   */
  sing(verse: string, event: string, note: XmlElement, converted: boolean): void {
    const sung = this.#at(verse, event)
    sung.singers.add(note)
    if (!converted) return
    sung.sings = true
    for (const extension of sung.extensions) {
      if (extension.note === note && !extension.afterSyllable) extension.aheadOfSyllable = true
    }
    settle(sung)
  }

  /** Starts a line at the syllable of an event, where none starts there yet. */
  start(verse: string, event: string): ReadLyricExtender {
    const sung = this.#at(verse, event)
    sung.started ??= { target: undefined }
    settle(sung)
    return sung.started
  }

  /**
   * Takes an <extend> that starts no line. `ofSyllable` says that it is a stop
   * on the lyric of a syllable, which ends the line before the event.
   * `reportUnclosed` runs once the event is settled, where no line is reached.
   */
  extend(
    verse: string,
    event: string,
    note: XmlElement,
    { stops, ofSyllable }: { stops: boolean; ofSyllable: boolean },
    reportUnclosed: () => void,
  ): void {
    const sung = this.#at(verse, event)
    const afterSyllable = !ofSyllable && sung.singers.has(note)
    sung.extensions.push({ note, stops, afterSyllable, aheadOfSyllable: false, reportUnclosed })
    settle(sung)
  }

  /** Whether a line of the verse runs to an event, as the notes read so far say. */
  endsAt(verse: string, event: string): boolean {
    const sung = this.#verses.get(verse)
    return sung?.before?.line.target === event || sung?.started?.target === event
  }

  /** Reports the last event of each verse, which no later one does. */
  finish(): void {
    for (const sung of this.#verses.values()) reportUnclosed(sung)
  }

  /** What the notes of an event state in a verse. The event before is settled for good. */
  #at(verse: string, event: string): VerseEvent {
    const last = this.#verses.get(verse)
    if (last?.event === event) return last
    if (last) reportUnclosed(last)
    const before = last?.open && {
      line: last.open,
      target: last.open.target,
      stopped: last.stopped,
    }
    const sung: VerseEvent = {
      event,
      before,
      singers: new Set(),
      extensions: [],
      sings: false,
      started: undefined,
      open: before?.line,
      stopped: before?.stopped ?? false,
      unclosed: [],
    }
    this.#verses.set(verse, sung)
    return sung
  }
}

function reportUnclosed({ unclosed }: VerseEvent): void {
  for (const extension of unclosed) extension.reportUnclosed()
}

/**
 * Settles what the notes of an event read so far come to, whatever order they
 * are written in.
 *
 * On the syllable's own note, the order is the source's: Finale writes the stop
 * of a line that ends on its own note after the syllable, and Dorico the stop
 * of the line before it ahead of the syllable. An <extend> on another note of
 * the chord reaches the line open before the chord. Where the syllable starts a
 * line, an <extend> that is not a stop restates that start: Finale writes it on
 * every note of the chord. One ahead of the syllable on its own note does not.
 */
function settle(sung: VerseEvent): void {
  const { event, before, started, extensions } = sung
  let beforeStopped = before?.stopped ?? false
  let startedStopped = false
  if (before) before.line.target = before.target
  if (started) started.target = undefined

  sung.unclosed = extensions.filter(({ stops, afterSyllable, aheadOfSyllable }) => {
    if (started && !stops && !aheadOfSyllable) return false
    if (afterSyllable) {
      if (!started) return true
      started.target = event
      startedStopped ||= stops
      return false
    }
    if (!before || before.stopped) return true
    before.line.target = event
    beforeStopped ||= stops
    return false
  })
  sung.open = sung.sings ? started : before?.line
  sung.stopped = sung.sings ? startedStopped : beforeStopped
}
