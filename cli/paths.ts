// How the command reads and compares the paths that it writes.

import { existsSync, lstatSync, readdirSync, readlinkSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, normalize, parse, resolve, sep } from 'node:path'

/** Where a path leads, and the links that it goes through to get there. */
interface Place {
  /** Absolute, with no link and no `..` in it. */
  path: string
  links: string[]
}

/** Linux refuses a path that goes through more links than this. */
const MAX_LINKS = 40

/** The target of the link at path, or undefined when no link is there. */
function linkTarget(path: string): string | undefined {
  try {
    return readlinkSync(path)
  } catch {
    return undefined
  }
}

/**
 * Follows path as the file system does: each link is followed before a `..`
 * after it is applied. A name that does not exist yet counts as a directory
 * still to be made. Windows removes each `..` by text before it follows a
 * link, so there this does the same.
 */
export function place(path: string): Place {
  const windows = process.platform === 'win32'
  const links: string[] = []
  let at = ''
  const names: string[] = []
  const enter = (absolute: string) => {
    const { root } = parse(absolute)
    // Letter case has no meaning in the name of a Windows drive or share.
    at = root.toUpperCase()
    names.unshift(...absolute.slice(root.length).split(sep))
  }

  enter(windows ? resolve(path) : isAbsolute(path) ? path : `${process.cwd()}/${path}`)
  for (let name = names.shift(); name !== undefined; name = names.shift()) {
    const next = join(at, name)
    const target = links.length < MAX_LINKS ? linkTarget(next) : undefined
    if (target === undefined) {
      at = next
      continue
    }
    links.push(next)
    const text = windows ? normalize(target) : target
    if (isAbsolute(text)) enter(text)
    else names.unshift(...text.split(sep))
  }
  return { path: at, links }
}

/**
 * The directory that the file system reaches by path, in a form with no `..`
 * after a link or after a directory that does not exist yet. It keeps the form
 * that the user gave where that form leads to the same place.
 */
export function directoryAt(path: string): string {
  const text = normalize(path)
  const reached = place(path).path
  return place(text).path === reached ? text : reached
}

function ancestors(path: string): string[] {
  const parent = dirname(path)
  return parent === path ? [path] : [path, ...ancestors(parent)]
}

/** The directory entry that a write to path replaces, which can be a link. */
export function entryAt(path: string): string {
  return join(place(dirname(path)).path, basename(path))
}

/** Every entry on the way to path: each link, each directory, and its end. */
export function entriesOn(path: string): string[] {
  const { path: end, links } = place(path)
  return [...links, ...ancestors(end)]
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
