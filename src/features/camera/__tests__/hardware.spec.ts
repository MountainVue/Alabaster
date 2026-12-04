import { describe, expect, it } from 'vitest'

import { hiddenControlNames, manualCounterpart } from '@/features/camera/hardware'
import type { OutpostControl } from '@/services/outpost/protocol'

function control(name: string, value: number): OutpostControl {
  return {
    id: 1,
    name,
    type: 'int',
    section: null,
    minimum: 0,
    maximum: 100,
    step: 1,
    default: value,
    value,
    menu: null,
    flags: [],
    editable: true,
    blocked: null,
    problems: [],
  }
}

describe('manualCounterpart', () => {
  const siblings = [
    control('exposure_absolute', 166),
    control('focus_absolute', 68),
    control('white_balance_temperature', 4600),
  ]

  it('hands the value back when an automatic mode is switched off', () => {
    expect(manualCounterpart('focus_auto', 0, siblings)?.name).toBe('focus_absolute')
    expect(manualCounterpart('white_balance_temperature_auto', 0, siblings)?.name).toBe(
      'white_balance_temperature',
    )
    expect(manualCounterpart('exposure_auto', 1, siblings)?.name).toBe('exposure_absolute')
    expect(manualCounterpart('exposure_auto', 2, siblings)?.name).toBe('exposure_absolute')
  })

  it('leaves the value alone while the mode stays automatic', () => {
    expect(manualCounterpart('focus_auto', 1, siblings)).toBeNull()
    expect(manualCounterpart('exposure_auto', 3, siblings)).toBeNull()
    expect(manualCounterpart('brightness', 0, siblings)).toBeNull()
    expect(manualCounterpart('auto_exposure', 1, [])).toBeNull()
  })
})

describe('hiddenControlNames', () => {
  it('keeps each name once and ignores anything that is not one', () => {
    expect(hiddenControlNames(['focus_absolute', 3, 'focus_absolute', null])).toEqual([
      'focus_absolute',
    ])
    expect(hiddenControlNames('focus_absolute')).toEqual([])
    expect(hiddenControlNames(undefined)).toEqual([])
  })
})
