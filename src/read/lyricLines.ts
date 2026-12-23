// The label and the language of each verse line. MusicXML writes them on every
// lyric, and MNX once for the line, over the whole score.

import type { LyricLineMetadata } from '../model/score.js'
import { reportAt, writtenAt } from './collector.js'
import type { ReportContext, WarningCollector, WrittenAt } from './collector.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, peekAttribute } from '../xml/tree.js'

/** The languages the words of a line state, each where it is first stated. */
interface LineWords {
  readonly languages: Map<string, WrittenAt>
  someStateNone: boolean
}

const NO_WORDS: LineWords = { languages: new Map(), someStateNone: false }

/** What the lyrics read so far state about each verse line of the score. */
export class LyricLines {
  /** The labels the lyrics of a line state, the first of them first. */
  readonly #labels = new Map<string, Set<string>>()
  /** The language of the lyrics that state none, by line, or for every line. */
  readonly #defaults = new Map<string | undefined, string>()
  readonly #words = new Map<string, LineWords>()

  /**
   * Takes a <lyric-language>, the language of the lyrics that state none.
   * Returns false for one that is not converted: one for a lyric name, which
   * is no line, or a second for the same lyrics in another language.
   */
  takeDefault(element: XmlElement): boolean {
    if (peekAttribute(element, 'name') !== undefined) return false
    const line = attribute(element, 'number')
    const lang = attribute(element, 'xml:lang')?.trim()
    if (!lang) return true
    const first = this.#defaults.get(line)
    if (first === undefined) this.#defaults.set(line, lang)
    return first === undefined || first === lang
  }

  /** Takes the label a <lyric> of the line states. */
  takeLabel(
    line: string,
    lyric: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    const label = attribute(lyric, 'name')?.trim()
    if (!label) return
    const labels = this.#labels.get(line) ?? new Set()
    this.#labels.set(line, labels)
    const [first] = labels
    if (first !== undefined && !labels.has(label)) {
      warnings.add(
        'unrepresentable:attribute',
        `The lyrics of line ${line} state a name of "${first}" and one of "${label}", and MNX ` +
          'states one for the line over the whole score. The first is the one converted.',
        context,
        lyric,
        'name',
      )
    }
    labels.add(label)
  }

  /** Takes the language a <text> of the line states, or that it states none. */
  takeWords(
    line: string,
    words: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    const found = this.#words.get(line) ?? { languages: new Map(), someStateNone: false }
    this.#words.set(line, found)
    const lang = attribute(words, 'xml:lang')?.trim()
    if (!lang) found.someStateNone = true
    else if (!found.languages.has(lang)) {
      found.languages.set(lang, writtenAt(words, context, warnings))
    }
  }

  /**
   * What is stated about the given lines, without the lines nothing is stated
   * about. Read once every part is, because the score's own language is the
   * line's only where some words of it state none.
   */
  metadata(
    lines: readonly string[],
    warnings: WarningCollector,
  ): ReadonlyMap<string, LyricLineMetadata> {
    return new Map(
      lines.flatMap((line): [string, LyricLineMetadata][] => {
        const [label] = this.#labels.get(line) ?? []
        const lang = this.#language(line, warnings)
        if (label === undefined && lang === undefined) return []
        return [
          [
            line,
            { ...(label !== undefined ? { label } : {}), ...(lang !== undefined ? { lang } : {}) },
          ],
        ]
      }),
    )
  }

  #language(line: string, warnings: WarningCollector): string | undefined {
    const byDefault = this.#defaults.get(line) ?? this.#defaults.get(undefined)
    const { languages, someStateNone } = this.#words.get(line) ?? NO_WORDS
    const [first] = languages.keys()
    const converted = (someStateNone ? byDefault : undefined) ?? first
    for (const [lang, where] of languages) {
      const others = someStateNone && byDefault === undefined && lang === first
      if (lang === converted && !others) continue
      reportAt(
        where,
        'unrepresentable:attribute',
        others
          ? `Some lyrics of line ${line} are in the language "${lang}" and others state none, ` +
              'and MNX states one for the line over the whole score. It is converted for all of them.'
          : `Some lyrics of line ${line} are in the language "${lang}" and others in ` +
              `"${String(converted)}", and MNX states one for the line over the whole score. ` +
              `"${String(converted)}" is the one converted.`,
        warnings,
        'xml:lang',
      )
    }
    return converted
  }
}
