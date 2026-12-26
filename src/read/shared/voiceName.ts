// The voice a note or a direction names. The reader of each, and the reads
// that look ahead of them, ask here.

import type { XmlElement } from '../../xml/parse.js'
import { trimmedText } from '../../xml/tree.js'

/** The voice a <voice> names, where there is one. An empty <voice> names none. */
export function voiceNamed(voice: XmlElement | undefined): string | undefined {
  return (voice && trimmedText(voice)) || undefined
}
