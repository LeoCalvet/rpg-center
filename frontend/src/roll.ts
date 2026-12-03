import type { DiceResult, Roll } from './types'
import { faceIcons } from './assimilation-icons'

export const rollDuration = 2300

function faceDescription(face: string) {
  return faceIcons(face).map(icon => icon.name).join(' + ') || 'vazia'
}

export function symbolCounts(faces: string[], adjustments: Partial<Record<'S' | 'A' | 'P', number>> = {}) {
  const symbols = [...faces.join('')]
  const count = (symbol: 'S' | 'A' | 'P') => Math.max(0, symbols.filter(value => value === symbol).length + (adjustments[symbol] ?? 0))
  return `${count('S')} Sucessos · ${count('A')} Adaptações · ${count('P')} Pressões`
}

export function diceResults(roll: Roll): DiceResult[] {
  if (roll.dice) return roll.dice
  return [{ sides: roll.sides, values: [roll.value] }]
}

export function rollExpression(roll: Roll): string {
  if (!roll.dice) return `d${roll.sides}`
  return roll.dice.map(group => `${group.values.length}d${group.sides}`).join(' + ')
}

export function rollResult(roll: Roll): string {
  if (roll.assimilation) {
    return diceResults(roll).map(group => `d${group.sides}: ${group.symbols?.map(faceDescription).join(', ')}`).join(' · ')
  }
  if (!roll.dice) return `${roll.value}`
  const values = roll.dice.map(group => group.values.join(', ')).join(' + ')
  return `${values} · Total: ${roll.value}`
}
