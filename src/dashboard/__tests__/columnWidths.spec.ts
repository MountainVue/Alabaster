import { describe, expect, it } from 'vitest'

import {
  columnWidthFractions,
  columnWidthRatios,
  columnWidthUnits,
  dashboardColumnWidthNames,
  defaultColumnWidths,
} from '@/dashboard/layout'

describe('column width geometry', () => {
  /*
   * The picker presents the names as one ladder from XS to XL, so a ratio out of
   * order would make the control lie about what it is about to do — and `normal`
   * has to stay exactly 1, because that is the ratio three equal columns were
   * laid out at before any of them could choose a width.
   */
  it('rises strictly from XS to XL, through a normal column of exactly 1', () => {
    const ratios = dashboardColumnWidthNames.map((name) => columnWidthRatios[name])

    expect(ratios).toEqual([...ratios].sort((a, b) => a - b))
    expect(new Set(ratios).size).toBe(ratios.length)
    expect(columnWidthRatios.normal).toBe(1)
  })

  it('gives every column its own track, in column order', () => {
    expect(columnWidthFractions(['xs', 'xl', 'xs'])).toEqual([
      columnWidthRatios.xs,
      columnWidthRatios.xl,
      columnWidthRatios.xs,
    ])
  })

  it('returns one track per stored width, which is the column count', () => {
    expect(columnWidthFractions(['xl', 'xl'])).toHaveLength(2)
    expect(columnWidthFractions(['s', 's', 's', 's', 's'])).toHaveLength(5)
  })

  /*
   * The width picker is hidden below two columns, so a width a profile kept
   * from when it had more would cap its only column short of the window with
   * nothing on screen to change it back.
   */
  it('renders a lone column as a normal one, whatever width it stored', () => {
    expect(columnWidthFractions(['xs'])).toEqual([columnWidthRatios.normal])
    expect(columnWidthUnits(['xl'])).toBe(1)
  })

  /*
   * The whole point of the cap: a row of narrow columns has to be worth less
   * total width than a row of normal ones, or "narrow" is only ever a statement
   * about the column beside it and three narrow columns fill the window exactly
   * like three normal ones would.
   */
  it('caps a narrow row well short of a normal row, and a wide row past it', () => {
    const narrow = columnWidthUnits(['xs', 'xs', 'xs'])
    const normal = columnWidthUnits(defaultColumnWidths('desktop'))
    const wide = columnWidthUnits(['xl', 'xl', 'xl'])

    expect(narrow).toBeLessThan(normal)
    expect(normal).toBeLessThan(wide)
    expect(normal).toBe(3)
  })

  it('counts a mixed row as the sum of its own columns', () => {
    expect(columnWidthUnits(['xs', 'xl', 'xs'])).toBeCloseTo(
      columnWidthRatios.xs * 2 + columnWidthRatios.xl,
    )
  })
})
