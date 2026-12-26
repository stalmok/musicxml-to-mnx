import type { Pitch, Step } from '../../model/score.js'
import { parseDecimal } from './numbers.js'
import { recogniser } from './tables.js'

// A recogniser narrows the value to the model's Step, so no cast is needed,
// and the list and Step are checked against each other in both directions.
export const isStep = recogniser<Step>({
  A: true,
  B: true,
  C: true,
  D: true,
  E: true,
  F: true,
  G: true,
})

// The steps of the scale in order from C, since staff height is counted
// diatonically, and where each sits in the octave in half steps.
const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const satisfies readonly Step[]
const SEMITONES: Readonly<Record<Step, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/**
 * How many semitones a source alters a pitch by, as the whole number of them
 * nearest to it, and whether that is the number it writes. Nothing where the
 * text states no number.
 *
 * MusicXML writes a decimal so that a microtone can state a quarter of a
 * semitone. A half-way alteration takes the smaller: a three-quarter flat is
 * drawn as a flat rather than as a double flat.
 */
export function parseSemitones(text: string): { nearest: number; whole: boolean } | undefined {
  const value = parseDecimal(text)
  if (value === undefined || !Number.isFinite(value)) return undefined
  if (Number.isInteger(value)) return { nearest: value, whole: true }
  const nearest = Math.sign(value) * Math.ceil(Math.abs(value) - 0.5)
  return { nearest: nearest === 0 ? 0 : nearest, whole: false }
}

/** A pitch's diatonic index: its octave times seven, plus the step's order. */
export function diatonicIndex(step: Step, octave: number): number {
  return octave * 7 + STEPS.indexOf(step)
}

/** A pitch's height in half steps above the C of octave 0. */
export function chromaticIndex(pitch: Pitch): number {
  return pitch.octave * 12 + SEMITONES[pitch.step] + pitch.alter
}

/**
 * The pitch `letters` steps higher on the staff and `halfSteps` higher in
 * sound. The letters settle the step, and the half steps its alteration, so
 * a C moved one letter and no half steps is a D double-flat.
 */
export function movedPitch(pitch: Pitch, letters: number, halfSteps: number): Pitch {
  const stepsFromC = diatonicIndex(pitch.step, pitch.octave) + letters
  /* v8 ignore next -- seven steps, and the remainder of seven is one of them. */
  const step = STEPS[((stepsFromC % 7) + 7) % 7] ?? 'C'
  const octave = Math.floor(stepsFromC / 7)
  return {
    step,
    octave,
    alter: chromaticIndex(pitch) + halfSteps - chromaticIndex({ step, octave, alter: 0 }),
  }
}
