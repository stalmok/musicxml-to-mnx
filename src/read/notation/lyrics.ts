// Reading the words under a note.
//
// A note carries one <lyric> per verse, and MNX keys the verses by the number
// the source gives them. The join keeps whatever the source puts between the
// pieces of a syllable, spaces included. It drops only layout: the whitespace
// around the whole syllable and any line break inside it.
//
// A verse is not always one <text>. Where two syllables are sung on one note,
// as often in French, MusicXML writes each as its own <text> with the elision
// character between them as an <elision>. Every piece is read, in the order
// written.
//
// A melisma line starts at a syllable that states <extend>. MNX states it on
// that syllable, with the last event it runs under as its target. MusicXML
// states that event with a later <lyric> that holds only an <extend>: a stop,
// or a continue, or one with no type. A line reaches the next syllable of its
// verse in its voice at most.

import type { Lyric, SequenceItem } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, text, trimmedText } from '../../xml/tree.js'
import type { ElementReader } from '../shared/element.js'
import type { LyricLines } from './lyricLines.js'
import type { MelismaLines } from './melismaLines.js'
import { reportHidden } from '../shared/unrepresentable.js'
import type { ReadingContext } from '../shared/readingContext.js'
import type { ReadLyricExtender, ReadPart } from '../shared/unfinished.js'

// MusicXML's syllabic values, in MNX's spelling. A syllable standing on its
// own carries no type in MNX, so "single", and no syllabic, map to
// nothing. Anything outside these is not a syllabic value.
const LYRIC_TYPES = new Map<string, 'start' | 'middle' | 'end' | undefined>([
  ['single', undefined],
  ['begin', 'start'],
  ['middle', 'middle'],
  ['end', 'end'],
])

/** What the lyrics read before this note leave standing. */
interface LyricState {
  melismaLines: MelismaLines
  lyricLines: LyricLines
}

const EXTEND_TYPES: ReadonlySet<string> = new Set(['start', 'stop', 'continue'])

/**
 * The syllables under a note, by the verse line each is sung on, and the
 * melisma lines that end at the note's event unless a later note takes them on. `event` is the id of that event,
 * and `voice` the voice it is in. A note of a chord adds its syllables to
 * those the chord's notes before it sing.
 */
export function readLyrics(
  element: ElementReader,
  voice: string | undefined,
  event: string,
  { melismaLines, lyricLines }: LyricState,
  context: ReadingContext,
  chord?: ReadonlyMap<string, Lyric>,
): { lyrics: Map<string, Lyric>; endingLines: ReadLyricExtender[] } {
  const lyrics = new Map(chord)
  const note = element.element
  const verses = new Set<string>()

  for (const lyric of element.blocks('lyric')) {
    const line = attribute(lyric.element, 'number') ?? '1'
    const key = JSON.stringify([voice, line])
    verses.add(key)
    // A <lyric> holds one <extend> at most, so child() is correct.
    const extend = lyric.child('extend')
    const stops = extend !== undefined && readExtendType(extend, context) === 'stop'
    const extendLine = (found: XmlElement, ofSyllable: boolean) => {
      melismaLines.extend(key, event, note, { stops, ofSyllable }, () => {
        context.report(
          'unclosed:spanner',
          `A lyric extends a melisma line of line ${line} under this note, and no syllable ` +
            'before it in its voice starts one. The line is not converted.',
          found,
        )
      })
    }
    lyricLines.takeLabel(line, lyric.element, context)
    for (const words of lyric.children('text')) {
      lyricLines.takeWords(line, words, context.location)
    }
    const verse = readVerse(lyric, line, context)

    if (!verse) {
      if (extend) extendLine(extend, false)
      continue
    }

    // MNX keys an event's lyrics by line, and the model does the same. A verse
    // stated twice the same way is read once, with a melisma line where
    // either copy starts one. Where the two differ, the first is converted
    // and the second is reported, and only the first starts or ends a line.
    const stated = lyrics.get(verse.line)
    if (stated && (stated.text !== verse.lyric.text || stated.type !== verse.lyric.type)) {
      context.report(
        'unrepresentable:lyric-line',
        `${chord ? 'A chord' : 'A note'} sings line ${verse.line} twice, as "${stated.text}" and as "${verse.lyric.text}", ` +
          'and MNX states one lyric per line on an event. The first is the one converted.',
        lyric.element,
      )
      melismaLines.sing(key, event, note, false)
      continue
    }
    melismaLines.sing(key, event, note, true)
    // A stop on the syllable's own lyric ends the line before it, as a stop
    // on a lyric of its own ahead of the syllable does.
    if (extend && stops) extendLine(extend, true)
    const sung = stated ?? verse.lyric
    const extender = extend && !stops ? melismaLines.start(key, event) : sung.extender
    lyrics.set(verse.line, extender ? { ...sung, extender } : sung)
  }
  const endingLines = [...verses].flatMap((verse) => melismaLines.endingAt(verse, event))
  return { lyrics, endingLines }
}

/**
 * Every verse line the parts sing, sorted by the source's verse number rather
 * than by first appearance, because a later verse can start earlier in the
 * score.
 */
export function lyricLineOrder(parts: readonly ReadPart[]): string[] {
  const lines = new Set<string>()
  const walk = (items: readonly SequenceItem[]): void => {
    for (const item of items) {
      if (item.kind === 'tuplet' || item.kind === 'grace' || item.kind === 'multiNoteTremolo') {
        walk(item.content)
      } else if (item.kind === 'event') {
        for (const line of item.lyrics.keys()) lines.add(line)
      }
    }
  }
  for (const part of parts) {
    for (const measure of part.measures) {
      for (const sequence of measure.sequences) walk(sequence.content)
    }
  }
  return [...lines].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

/** A verse as written: the line it is sung on, and what is sung there. */
interface Verse {
  line: string
  lyric: Lyric
}

/**
 * The type of an <extend>, or nothing where it states none. A type MusicXML
 * does not define is reported, and read as none.
 */
function readExtendType(extend: XmlElement, context: ReadingContext): string | undefined {
  const type = attribute(extend, 'type')
  if (type === undefined || EXTEND_TYPES.has(type)) return type
  context.report(
    'unresolved:attribute-value',
    `An <extend> of type "${type}" is not one MusicXML defines, so it is read as stating ` +
      'no type.',
    extend,
    'type',
  )
  return undefined
}

function readVerse(lyric: ElementReader, line: string, context: ReadingContext): Verse | undefined {
  const text = joinSyllables(lyric)

  // A <lyric> can carry no words: one holding only an <extend> continues a
  // melisma under a later note, and a <text> holding one space draws nothing.
  // There is no syllable to write. Hiding such a lyric hides nothing the
  // output draws, so its print-object is read with no warning.
  if (text === undefined) {
    attribute(lyric.element, 'print-object')
    // A <syllabic> over no words joins a syllable that is not there. Nothing
    // is lost, so it is read and not reported.
    for (const found of lyric.children('syllabic')) lyric.readWhole(found)
    return undefined
  }

  // MNX's event lyric states a text and a type, and nothing about
  // visibility, so a hidden lyric is drawn and the hiding reported.
  reportHidden(lyric.element, context)

  const [first, ...rest] = lyric.children('syllabic')
  const [extra] = rest
  if (extra) {
    // Each <syllabic> belongs to the <text> after it, so an elided verse can
    // carry several. MNX states one type per event. Only the first survives,
    // because it says how the syllable joins the one before it. One warning
    // covers the rest.
    for (const found of rest) lyric.readWhole(found)
    context.report(
      'unrepresentable:lyric-syllabic',
      'A lyric states how each of its elided syllables joins its word, and MNX states ' +
        'one for the event. The first is the one converted.',
      extra,
    )
  }

  // No <syllabic> means the syllable stands on its own, as "single" does.
  if (!first) return { line, lyric: { text, type: undefined } }

  const spelling = trimmedText(first)
  if (!LYRIC_TYPES.has(spelling)) {
    context.report(
      'unresolved:element-value',
      `A <syllabic> of "${spelling}" is not one MusicXML defines, so the syllable is ` +
        'converted with no type.',
      first,
    )
  }
  return { line, lyric: { text, type: LYRIC_TYPES.get(spelling) } }
}

/**
 * The whole syllable under this note, or nothing where the verse states no
 * words. The pieces are joined in document order with whatever the source put
 * between them, and no separator is added. Some exporters write the pieces
 * with no <elision> between them.
 *
 * The joined syllable is trimmed at both ends, and any line break inside it
 * is dropped. A pretty-printer writes an element's text on its own indented
 * line, and many sources carry a trailing space. A syllable of only
 * whitespace states no words.
 */
function joinSyllables(lyric: ElementReader): string | undefined {
  const texts = lyric.children('text')
  lyric.children('elision')
  if (texts.length === 0) return undefined

  let joined = ''
  for (const part of lyric.element.children) {
    if (part.name === 'text' || part.name === 'elision') joined += text(part)
  }
  const sung = joined.replace(LAYOUT_BREAK, '').trim()
  return sung === '' ? undefined : sung
}

// A run of ASCII whitespace holding a line break: how a pretty-printer lays
// out a <text>. Dropped, not collapsed to a space: hensel-1-sehnsucht writes
// one verse both ways, and the one without the break runs its pieces together.
//
// A no-break space is not in the class. It is the source drawing an indent,
// as that same file does before both its verses, and taking it with the break
// would join "y" and "a" as "ya".
const LAYOUT_BREAK = /[ \t\r\n]*[\r\n][ \t\r\n]*/g
