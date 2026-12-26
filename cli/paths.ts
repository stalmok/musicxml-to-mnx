// How the command compares the paths that it writes.

import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** The path itself and every directory above it. */
export function ancestors(path: string): string[] {
  const parent = dirname(path)
  return parent === path ? [path] : [path, ...ancestors(parent)]
}

/** One form for all names that some file system takes as the same name. */
function fold(path: string): string {
  return path.normalize('NFD').toUpperCase().toLowerCase()
}

function swapCase(name: string): string {
  return name.replace(/[a-z]/gi, (letter) =>
    letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase(),
  )
}

/**
 * Whether dir takes the names a and b, which differ in letter case, as one
 * entry. Case is a property of each directory, and a new directory takes it
 * from its parent. The check looks up an entry that exists by its name in the
 * other case, so it writes nothing. Where no entry can answer, the names count
 * as one: a wrong "no" would let two writes collide.
 */
function takesAsOne(dir: string, a: string, b: string): boolean {
  if (!existsSync(dir)) return takesAsOne(dirname(dir), a, b)
  try {
    const names = readdirSync(dir)
    if (names.includes(a) && names.includes(b)) return false
    const probe = names.map(swapCase).find((swapped) => !names.includes(swapped))
    return (
      probe === undefined || lstatSync(join(dir, probe), { throwIfNoEntry: false }) !== undefined
    )
  } catch {
    return true
  }
}

/**
 * Whether two absolute paths, either of which may not exist yet, name one
 * directory entry. It compares the names and follows no link.
 */
export function sameEntry(a: string, b: string): boolean {
  if (a === b) return true
  if (fold(a) !== fold(b)) return false
  const [nameA, nameB] = [basename(a), basename(b)]
  if (nameA !== nameB && !takesAsOne(dirname(a), nameA, nameB)) return false
  // Two Windows drive roots can differ in case and have no parent.
  return dirname(a) === a || sameEntry(dirname(a), dirname(b))
}
