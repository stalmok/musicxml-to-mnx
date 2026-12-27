// MusicXML's color attribute, read into MNX's color string.
//
// MusicXML writes a color as #RRGGBB, or as #AARRGGBB with an alpha channel
// first. MNX's color is a string of no stated form. The one color form the
// schema states elsewhere is #rrggbb, with no alpha. The six-digit form is
// carried as written. A fully opaque alpha says nothing and is dropped. Any
// other alpha is reported, and the color is converted opaque.

import type { XmlElement } from '../../xml/parse.js'
import { attribute } from '../../xml/tree.js'
import type { ReadingContext } from './readingContext.js'

const RGB = /^#[0-9A-Fa-f]{6}$/
const ARGB = /^#[0-9A-Fa-f]{8}$/

/** The color an element is drawn in, or undefined where none survives. */
export function readColor(element: XmlElement, context: ReadingContext): string | undefined {
  const written = attribute(element, 'color')
  if (written === undefined) return undefined

  if (RGB.test(written)) return written

  if (ARGB.test(written)) {
    const opaque = `#${written.slice(3)}`
    if (written.slice(1, 3).toUpperCase() === 'FF') return opaque
    context.report(
      'unrepresentable:color',
      `A color of "${written}" has an alpha channel, and MNX states no form for one. ` +
        'The color is converted opaque.',
      element,
      'color',
    )
    return opaque
  }

  context.report(
    'unresolved:attribute-value',
    `A color of "${written}" is not a MusicXML color, and is not carried over.`,
    element,
    'color',
  )
  return undefined
}
