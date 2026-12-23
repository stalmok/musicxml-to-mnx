// The label and the language of each verse line. MusicXML writes them on every
// lyric, and MNX once for the line, over the whole score.

import type { LyricLineMetadata } from '../model/score.js'
import type { ReportContext, WarningCollector } from './collector.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, peekAttribute } from '../xml/tree.js'

/** What each property is written as in MusicXML. */
const STATED_BY = { label: 'name', lang: 'xml:lang' } as const satisfies Record<
  keyof LyricLineMetadata,
  string
>

/** What the lyrics read so far state about each verse line of the score. */
export class LyricLines {
  readonly #stated = new Map<string, LyricLineMetadata>()
  readonly #reported = new Set<string>()
  readonly #defaults = new Map<string, string>()
  #default: string | undefined

  /**
   * Takes a <lyric-language>, the language of the lyrics that state none.
   * Returns false for one that speaks for a lyric name, which is no line.
   */
  takeDefault(element: XmlElement): boolean {
    if (peekAttribute(element, 'name') !== undefined) return false
    const line = attribute(element, 'number')
    const lang = attribute(element, 'xml:lang')?.trim()
    if (!lang) return true
    if (line === undefined) this.#default ??= lang
    else if (!this.#defaults.has(line)) this.#defaults.set(line, lang)
    return true
  }

  /** Takes the label a <lyric> states, or the language a <text> of it does. */
  take(
    line: string,
    property: keyof LyricLineMetadata,
    element: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    const name = STATED_BY[property]
    const value = attribute(element, name)?.trim()
    if (!value) return
    const stated = this.#of(line)
    const first = stated[property]
    if (first === undefined) {
      this.#stated.set(line, { ...stated, [property]: value })
      return
    }
    const key = JSON.stringify([line, property, value])
    if (first === value || this.#reported.has(key)) return
    this.#reported.add(key)
    warnings.add(
      'unrepresentable:attribute',
      `The lyrics of line ${line} state a ${name} of "${first}" and one of "${value}", and MNX ` +
        'states one for the line over the whole score. The first is the one converted.',
      context,
      element,
      name,
    )
  }

  /** What is stated about the given lines, without the lines nothing is stated about. */
  metadata(lines: readonly string[]): ReadonlyMap<string, LyricLineMetadata> {
    return new Map(
      lines
        .map((line) => [line, this.#of(line)] as const)
        .filter(([, stated]) => Object.keys(stated).length > 0),
    )
  }

  #of(line: string): LyricLineMetadata {
    const lang = this.#defaults.get(line) ?? this.#default
    return { ...(lang !== undefined ? { lang } : {}), ...this.#stated.get(line) }
  }
}
