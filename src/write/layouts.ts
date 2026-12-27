// Writes the layouts: how the staves of the parts are grouped, braced and
// labelled, for the score and for each system that changes them.

import { countedId } from '../ids.js'
import type { HiddenStaff, GlobalMeasure, GroupingItem, Part, Score } from '../model/score.js'
import type {
  MNXLabelRefType,
  MNXLayoutStaff,
  MNXStaffGroup,
  MNXSystemLayout,
} from '../types/mnx.js'

/** The ids of the staves that draw a performer's first part, by the part's id. */
type StaffIds = ReadonlyMap<string, readonly string[]>

/**
 * Names the staves that a performer's parts share, for one layout, after the
 * `count` staves the layouts before it name. The staves draw the first part, and
 * staff changes draw the others there.
 */
function performerStaves(score: Score, count: number): StaffIds {
  const ids = new Map<string, string[]>()
  const first = new Set((score.performers ?? []).map(({ parts }) => parts[0]))
  for (const { id, staves } of score.parts) {
    if (!first.has(id)) continue
    ids.set(
      id,
      Array.from({ length: staves }, () => countedId('layoutStaff', (count += 1))),
    )
  }
  return ids
}

export const startsSystem = (measure: GlobalMeasure | undefined): boolean =>
  measure !== undefined && (measure.systemBreak || measure.pageBreak)

export const writesPages = (score: Score): boolean =>
  score.performers !== undefined || score.globalMeasures.some(startsSystem)

/** The layouts of a document, and what each names. */
export interface Layouts {
  written: MNXSystemLayout[]
  /** The id of the layout the score is drawn by. */
  score: string
  /** The id of the layout a system is drawn by where it changes a staff, by its first measure. */
  bySystem: ReadonlyMap<number, string>
  /** The ids of the staves in the layout of the system that starts at a measure. */
  staffIds: (start: number | undefined) => StaffIds
}

/** What one layout draws otherwise than the part list states it. */
interface LayoutChanges {
  /** The staves it leaves out, by the part's id. */
  readonly leftOut: ReadonlyMap<string, ReadonlySet<number>>
  /** The labels that stand in place of the part's name, by the part's id. */
  readonly labels: ReadonlyMap<string, string>
}

/**
 * The instrument grouping as a layout: one system layout whose content nests
 * staff groups around staves. Written when the source draws groups, when a
 * performer's parts share a staff, when a system leaves a staff out or labels one
 * by another name, or when any part has more than one staff: parts[i].staves says two staves, but only a
 * layout says they are one braced instrument with connected barlines. A score
 * with none of these gets no layout.
 *
 * The score names the layout that draws every staff by its part's name. A system
 * that hides or relabels staves names one of its own, and the systems that
 * change the same ones share it. A score that states no systems is drawn by one
 * layout throughout.
 */
export function writeLayouts(score: Score): Layouts | undefined {
  // The first of a performer's parts has the staff, and the others share it.
  const sharing = new Set((score.performers ?? []).flatMap(({ parts }) => parts.slice(1)))
  const hiding = score.hiddenStaves ?? new Map<number, readonly HiddenStaff[]>()
  const labelling = score.staffLabels ?? new Map<number, ReadonlyMap<string, string>>()
  const changed = new Set([...hiding.keys(), ...labelling.keys()])
  const grouping: readonly GroupingItem[] =
    score.grouping.length > 0
      ? score.grouping
      : sharing.size > 0 || changed.size > 0 || score.parts.some((part) => part.staves > 1)
        ? score.parts
            .filter((part) => !sharing.has(part.id))
            .map((part) => ({ kind: 'part', part: part.id }))
        : []
  if (grouping.length === 0) return undefined

  const parts = new Map(score.parts.map((part) => [part.id, part]))
  const written: MNXSystemLayout[] = []
  const ids = new Map<string, string>()
  const staffIds = new Map<string, StaffIds>()
  let named = 0
  const layoutOf = (
    hidden: readonly HiddenStaff[] = [],
    labels: ReadonlyMap<string, string> = new Map(),
  ): string => {
    const key = JSON.stringify([hidden.map(({ part, staff }) => [part, staff]), [...labels]])
    const existing = ids.get(key)
    if (existing !== undefined) return existing
    const leftOut = new Map<string, Set<number>>()
    for (const { part, staff } of hidden) {
      leftOut.set(part, (leftOut.get(part) ?? new Set()).add(staff))
    }
    const id = countedId('layout', written.length + 1)
    ids.set(key, id)
    const staves = performerStaves(score, named)
    named += [...staves.values()].flat().length
    staffIds.set(id, staves)
    written.push({
      id,
      content: grouping.flatMap((item) =>
        writeGroupingItem(item, parts, staves, { leftOut, labels }),
      ),
    })
    return id
  }
  const paged = writesPages(score)
  const layoutAt = (start: number) => layoutOf(hiding.get(start), labelling.get(start))
  const scoreLayout = paged ? layoutOf() : layoutAt(0)
  const bySystem = new Map(
    paged
      ? [...changed].sort((a, b) => a - b).map((start) => [start, layoutAt(start)] as const)
      : [],
  )
  return {
    written,
    score: scoreLayout,
    bySystem,
    staffIds: (start) =>
      staffIds.get((start !== undefined ? bySystem.get(start) : undefined) ?? scoreLayout) ??
      new Map(),
  }
}

/**
 * Which of a part's names labels its staves. A renderer reads staff labels
 * from the layout, so a staff that names none draws none. MusicXML draws the
 * full name on the first system and the short name after it, which MNX calls
 * auto. The ref is stated even where it is auto.
 */
function labelRefType(part: Part): MNXLabelRefType | undefined {
  if (part.name !== undefined) return part.shortName !== undefined ? 'auto' : 'name'
  return part.shortName !== undefined ? 'shortName' : undefined
}

/** The label of a part's staves: the one the layout gives it, else the part's name. */
function writeLabel(
  part: Part,
  { labels }: LayoutChanges,
  target: { target?: string },
): Pick<MNXStaffGroup, 'label' | 'labelRef'> {
  const label = labels.get(part.id)
  if (label !== undefined) return label === '' ? {} : { label }
  const ref = labelRefType(part)
  return ref !== undefined ? { labelRef: { ref, ...target } } : {}
}

/**
 * The braced group a multi-staff part draws. MusicXML leaves the grand staff
 * implicit; MNX states it, as a braced group labelled with the part's name.
 * The barline style is stated because the schema declares no default for it.
 * "instrument" connects the staves of one part. The label's target is stated
 * because a group has no part of its own to fall back on.
 */
function writeGrandStaff(
  part: Part,
  id: string,
  staffIds: StaffIds,
  changes: LayoutChanges,
): MNXStaffGroup | undefined {
  const staves = Array.from({ length: part.staves }, (_, index) => index).filter(
    (index) => !changes.leftOut.get(id)?.has(index + 1),
  )
  if (staves.length === 0) return undefined
  return {
    type: 'group',
    symbol: 'brace',
    barlineStyle: 'instrument',
    ...writeLabel(part, changes, { target: id }),
    content: staves.map((index) => ({
      type: 'staff',
      ...writeStaffId(staffIds, id, index),
      sources: [{ part: id, staff: index + 1 }],
    })),
  }
}

function writeStaffId(staffIds: StaffIds, part: string, index: number): { id?: string } {
  const id = staffIds.get(part)?.[index]
  return id !== undefined ? { id } : {}
}

function writeGroupingItem(
  item: GroupingItem,
  parts: ReadonlyMap<string, Part>,
  staffIds: StaffIds,
  changes: LayoutChanges,
): (MNXStaffGroup | MNXLayoutStaff)[] {
  if (item.kind === 'part') {
    const part = parts.get(item.part)
    /* v8 ignore next 2 -- the reader prunes every grouping part the score
       does not write, so the map covers the whole grouping. */
    if (part === undefined) throw new Error('A layout staff points at a part the score lacks.')
    if (part.staves > 1) {
      const grandStaff = writeGrandStaff(part, item.part, staffIds, changes)
      return grandStaff ? [grandStaff] : []
    }
    if (changes.leftOut.get(item.part)?.has(1)) return []

    return [
      {
        type: 'staff',
        ...writeStaffId(staffIds, item.part, 0),
        // Without a target, the label is that of the part the staff draws,
        // which a staff change replaces.
        ...writeLabel(part, changes, staffIds.has(item.part) ? { target: item.part } : {}),
        sources: [{ part: item.part }],
      },
    ]
  }
  // A brace group holding one multi-staff part restates the part's own grand
  // staff, and nested, a renderer draws two braces. The two fold into one
  // group, with the source group's label and barline style where it states
  // them. A renderer draws both a label and a labelRef, so the group's own
  // label replaces the part's.
  const only = item.content.length === 1 ? item.content[0] : undefined
  if (item.symbol === 'brace' && only?.kind === 'part') {
    const part = parts.get(only.part)
    if (part !== undefined && part.staves > 1) {
      const grandStaff = writeGrandStaff(part, only.part, staffIds, changes)
      if (grandStaff === undefined) return []
      const { label, labelRef, ...unlabelled } = grandStaff
      // A name the part changes to replaces both.
      const own = changes.labels.has(only.part) ? label : (item.label ?? label)
      return [
        {
          ...unlabelled,
          ...(own !== undefined ? { label: own } : labelRef !== undefined ? { labelRef } : {}),
          ...(item.barlineStyle !== undefined ? { barlineStyle: item.barlineStyle } : {}),
        },
      ]
    }
  }

  const content = item.content.flatMap((inner) =>
    writeGroupingItem(inner, parts, staffIds, changes),
  )
  if (content.length === 0) return []
  return [
    {
      type: 'group',
      ...(item.symbol !== undefined ? { symbol: item.symbol } : {}),
      ...(item.label !== undefined ? { label: item.label } : {}),
      ...(item.barlineStyle !== undefined ? { barlineStyle: item.barlineStyle } : {}),
      content,
    },
  ]
}
