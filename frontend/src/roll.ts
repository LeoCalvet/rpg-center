import type { DiceResult, Roll } from './types'

export const rollDuration = 2300

export function diceResults(roll: Roll): DiceResult[] {
  if (roll.dice) return roll.dice
  return [{ sides: roll.sides, values: [roll.value] }]
}

export function rollExpression(roll: Roll): string {
  if (!roll.dice) return `d${roll.sides}`
  return roll.dice.map(group => `${group.values.length}d${group.sides}`).join(' + ')
}

export function rollResult(roll: Roll): string {
  if (!roll.dice) return `${roll.value}`
  const values = roll.dice.map(group => group.values.join(', ')).join(' + ')
  return `${values} · Total: ${roll.value}`
}
