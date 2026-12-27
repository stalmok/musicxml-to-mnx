// A <print> says how the score is laid out from its measure on. The system
// and page breaks are notation MNX states as the score rendering's pages and
// systems; most of the rest of the element is spacing and numbering with no
// home there.

import { attribute } from '../../xml/tree.js'
import type { ElementReader } from '../shared/element.js'
import { NO_HOME_ATTRIBUTES } from '../shared/unrepresentable.js'
import type { ReadingContext } from '../shared/readingContext.js'

export interface PrintReading {
  systemBreak: boolean
  pageBreak: boolean
}

// The attributes a <print> may carry besides the two breaks, reported here
// under a code of their own rather than by the sweep.
const UNCARRIED_PRINT_ATTRIBUTES = [...NO_HOME_ATTRIBUTES]
  .filter((entry) => entry.startsWith('print '))
  .map((entry) => entry.slice('print '.length))

/**
 * The breaks a <print> states. The names it changes are read apart (see
 * nameChanges.ts). Its other children (system and page layout, measure
 * numbering) are left to the unread-child sweep, which reports each by name.
 */
export function readPrint(element: ElementReader, context: ReadingContext): PrintReading {
  for (const name of UNCARRIED_PRINT_ATTRIBUTES) {
    const value = attribute(element.element, name)
    if (value !== undefined) {
      context.report(
        'unrepresentable:print-detail',
        `A <print> states a ${name} of "${value}", which MNX's pages and systems ` +
          'cannot state.',
        element.element,
        name,
      )
    }
  }

  // Only "yes" breaks; new-system="no" states the absence of a break, which
  // is also what an unwritten attribute means.
  return {
    systemBreak: attribute(element.element, 'new-system') === 'yes',
    pageBreak: attribute(element.element, 'new-page') === 'yes',
  }
}
