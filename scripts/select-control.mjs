import assert from 'node:assert/strict'

/** Choose through the same visible control used by a desktop user. */
export async function selectOption(control, value) {
  control = control.and(control.page().locator('[role="combobox"], select'))
  if (await control.evaluate((node) => node.tagName === 'SELECT')) return control.selectOption(value)
  await control.click()
  const options = control.page().locator('.select-popover:popover-open [role="option"]')
  const index = await options.evaluateAll(
    (nodes, value) => nodes.findIndex((node) => node.dataset.value === String(value)),
    value
  )
  assert(index >= 0, `Missing select option: ${value}`)
  await options.nth(index).click()
}

export const selectedValue = (control) =>
  control.and(control.page().locator('[role="combobox"], select')).evaluate((node) => node.value)
