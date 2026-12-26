// Which files the command has read or written, so that a write to one of them
// can be refused.

import { statSync } from 'node:fs'
import { place, sameEntry } from './paths.js'

/** What names a file whose file system gives it no inode number. */
interface Unnumbered {
  path: string
  stamp: string
}

/**
 * The identity of the file at path, or undefined when nothing is there. The
 * device and inode name one file through links, other path forms and letter
 * case. A bigint keeps a 64-bit Windows file id exact.
 *
 * Some network and user-space file systems report an inode of 0 for every
 * file. There, the path without links names the file. The size and the time of
 * the last change also count, because a hard link has a path of its own.
 */
function identify(path: string): { id: string } | Unnumbered | undefined {
  try {
    const { dev, ino, size, mtimeNs } = statSync(path, { bigint: true })
    if (ino !== 0n) return { id: `${String(dev)}:${String(ino)}` }
    return { path: place(path).path, stamp: [dev, size, mtimeNs].join(':') }
  } catch {
    return undefined
  }
}

/** Files, each with the name to report it by. */
export class KnownFiles {
  private readonly byId = new Map<string, string>()
  private readonly withoutId: (Unnumbered & { name: string })[] = []

  /** Adds the file at path. A file that is already known keeps its name. */
  add(path: string, name: string): void {
    const file = identify(path)
    if (file === undefined) return
    if (!('id' in file)) this.withoutId.push({ ...file, name })
    else if (!this.byId.has(file.id)) this.byId.set(file.id, name)
  }

  /** The name of the known file at path, if there is one. */
  nameAt(path: string): string | undefined {
    const file = identify(path)
    if (file === undefined) return undefined
    if ('id' in file) return this.byId.get(file.id)
    const { path: end, stamp } = file
    return this.withoutId.find((known) => known.stamp === stamp || sameEntry(known.path, end))?.name
  }
}
