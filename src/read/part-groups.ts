// Reads the <part-group> edges of a part list into the score's instrument
// grouping: a tree of groups drawn with brackets or braces around parts, in
// document order. Two edges pair by number, like other paired markers, and
// groups nest by where their edges fall between the score-parts.

import { MusicXMLError } from '../errors.js'
import type { DocumentPath } from '../errors.js'
import type { GroupingItem, PartGroup } from '../model/score.js'
import type { WarningCollector } from './collector.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, requireAttribute, trimmedText } from '../xml/tree.js'
import type { ElementReader } from './element.js'
import { drawnName } from './element.js'

/**
 * The most part groups open at once. Groups nest by number, not by element,
 * so the parser's depth limit does not bound them. The same limit keeps a
 * hostile part list from exhausting the stack in each walk over the grouping.
 */
const MAX_OPEN_GROUPS = 256

/** A part group whose stop has not arrived yet. */
interface OpenPartGroup {
  number: string
  symbol: PartGroup['symbol']
  label: string | undefined
  barlineStyle: PartGroup['barlineStyle']
  content: GroupingItem[]
  /** The start edge, for reporting a stop that never comes. */
  element: XmlElement
  /** Set once a crossing stop was reported, so the close is not reported twice. */
  crossed?: boolean
}

/**
 * Builds the grouping while the part list is walked: score-parts and group
 * edges arrive in document order, and a group's members are whatever falls
 * between its two edges.
 */
export class GroupingBuilder {
  readonly #top: GroupingItem[] = []
  readonly #open: OpenPartGroup[] = []
  #groups = 0

  // Into the innermost group whose stop has not arrived, like the source's
  // own nesting.
  #place(item: GroupingItem): void {
    ;(this.#open.at(-1)?.content ?? this.#top).push(item)
  }

  /** A <score-part>, in document order. */
  part(id: string): void {
    this.#place({ kind: 'part', part: id })
  }

  /** A <part-group> edge, in document order. */
  edge(group: ElementReader, warnings: WarningCollector, path: DocumentPath): void {
    const element = group.element
    // The type pairs the edges, so an edge without one, or with one that
    // names neither edge, is structurally broken.
    const type = requireAttribute(element, 'type', path)
    const number = attribute(element, 'number') ?? '1'
    if (type === 'start') {
      if (this.#open.length === MAX_OPEN_GROUPS) {
        throw new MusicXMLError(`Part groups nest more than ${String(MAX_OPEN_GROUPS)} deep.`, {
          path: [...path, 'part-group'],
          line: element.line,
        })
      }
      this.#open.push({
        number,
        symbol: groupSymbolOf(group, warnings),
        label: drawnName(group, 'group-name'),
        barlineStyle: groupBarlineOf(group, warnings),
        content: [],
        element,
      })
    } else if (type === 'stop') {
      this.#stop(number, element, warnings)
    } else {
      throw new MusicXMLError(`A <part-group> type must be "start" or "stop", found "${type}".`, {
        path: [...path, 'part-group'],
        line: element.line,
      })
    }
  }

  #stop(number: string, element: XmlElement, warnings: WarningCollector): void {
    if (this.#open.at(-1)?.number === number) {
      const closed = this.#open.pop()
      if (closed) {
        this.#place(closedGroup(closed))
        this.#groups += 1
      }
      return
    }
    const crossed = [...this.#open].reverse().find((entry) => entry.number === number)
    if (crossed) {
      // The stop arrives while a group started after this one is still open,
      // so their edges cross. MusicXML allows that; MNX's layout tree cannot
      // hold it, so this group runs to the end of the part list instead.
      crossed.crossed = true
      warnings.add(
        'unrepresentable:part-group-overlap',
        'The edges of two part groups cross, which an MNX layout cannot hold. The ' +
          'one stopping here runs to the end of the part list instead.',
        {},
        element,
      )
    } else {
      warnings.add(
        'unclosed:part-group',
        'A part group stops where none had started, and draws nothing.',
        {},
        element,
      )
    }
  }

  /**
   * Closes what is still open and hands the grouping over. A grouping without
   * a single group says nothing a plain part list does not, so none is kept.
   */
  finish(warnings: WarningCollector): readonly GroupingItem[] {
    // A group with no stop runs to the end of the list. Groups close
    // innermost first, so the nesting stays correct.
    for (let closed = this.#open.pop(); closed; closed = this.#open.pop()) {
      if (!closed.crossed) {
        warnings.add(
          'unclosed:part-group',
          'A part group starts where nothing stops it, and runs to the end of the part list.',
          {},
          closed.element,
        )
      }
      this.#place(closedGroup(closed))
      this.#groups += 1
    }
    return this.#groups > 0 ? this.#top : []
  }
}

/**
 * The grouping with only parts the score wrote, so no staff of a layout
 * points at a part that does not exist, and without groups left empty, which
 * would draw a bracket around nothing. With no group left, the whole
 * grouping goes: a layout of bare staves states nothing the part list does
 * not. A layout draws only the staves it names, so each written part the list
 * never mentions follows the listed ones, in score order.
 */
export function writtenGrouping(
  items: readonly GroupingItem[],
  written: readonly string[],
): readonly GroupingItem[] {
  const pruned = prunedItems(items, new Set(written))
  if (!pruned.some((item) => item.kind === 'group')) return []
  const listed = new Set(partsIn(pruned))
  // A staff names its part by id, so a second part sharing one adds no staff.
  const unlisted = [...new Set(written)].filter((part) => !listed.has(part))
  return [...pruned, ...unlisted.map((part): GroupingItem => ({ kind: 'part', part }))]
}

function partsIn(items: readonly GroupingItem[]): string[] {
  return items.flatMap((item) => (item.kind === 'part' ? [item.part] : partsIn(item.content)))
}

function prunedItems(items: readonly GroupingItem[], written: ReadonlySet<string>): GroupingItem[] {
  return items.flatMap((item): GroupingItem[] => {
    if (item.kind === 'part') return written.has(item.part) ? [item] : []
    const content = prunedItems(item.content, written)
    // A group around nothing draws nothing, so leaving it out loses nothing.
    if (content.length === 0) return []
    return [{ ...item, content }]
  })
}

/** The group as the model holds it, without the number that paired its edges. */
function closedGroup(open: OpenPartGroup): GroupingItem {
  return {
    kind: 'group',
    symbol: open.symbol,
    label: open.label,
    barlineStyle: open.barlineStyle,
    content: open.content,
  }
}

/**
 * The symbol a group is drawn with. MusicXML's default is "none", which MNX
 * spells "noSymbol". A <part-group> holds at most one <group-symbol>, so
 * child() is correct.
 */
function groupSymbolOf(group: ElementReader, warnings: WarningCollector): PartGroup['symbol'] {
  const element = group.child('group-symbol')
  if (!element) return 'noSymbol'
  const text = trimmedText(element)
  if (text === 'bracket' || text === 'square' || text === 'brace') return text
  if (text === 'none' || text === '') return 'noSymbol'
  if (text === 'line') {
    // A real symbol with no MNX spelling: the group is kept, with no symbol
    // stated rather than one the source did not draw.
    warnings.add(
      'unrepresentable:group-symbol',
      `A part group is drawn with a "${text}" symbol, which MNX cannot state. ` +
        'The group is kept with no symbol.',
      {},
      element,
    )
    return undefined
  }
  warnings.addUndefinedText(element, 'and the group is kept with no symbol.', {})
  return undefined
}

/**
 * How barlines run through the group. A <part-group> holds at most one
 * <group-barline>, so child() is correct.
 */
function groupBarlineOf(
  group: ElementReader,
  warnings: WarningCollector,
): PartGroup['barlineStyle'] {
  const element = group.child('group-barline')
  if (!element) return undefined
  const text = trimmedText(element)
  if (text === 'yes') return 'unified'
  if (text === 'no') return 'individual'
  if (text === 'Mensurstrich') return 'mensurstrich'
  warnings.addUndefinedText(element, 'and is not carried over.', {})
  return undefined
}
