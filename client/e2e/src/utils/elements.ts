export async function getCheckbox (name: string) {
  const input = $(`my-peertube-checkbox input[id=${name}]`)
  await input.waitForExist()

  return input.parentElement()
}

export function isCheckboxSelected (name: string) {
  return $(`input[id=${name}]`).isSelected()
}

export async function setCheckboxEnabled (name: string, enabled: boolean) {
  if (await isCheckboxSelected(name) === enabled) return

  const checkbox = await getCheckbox(name)

  await checkbox.scrollIntoView({ block: 'center' })
  await checkbox.waitForClickable()
  await checkbox.click()
}

// ---------------------------------------------------------------------------

export async function isRadioSelected (name: string) {
  await $(`input[id=${name}] + label`).waitForClickable()

  return $(`input[id=${name}]`).isSelected()
}

export async function clickOnRadio (name: string) {
  const label = $(`input[id=${name}] + label`)

  await label.waitForClickable()
  await label.click()
}

// ---------------------------------------------------------------------------

export async function selectCustomSelect (id: string, valueLabel: string, options: {
  filter?: boolean // default false
} = {}) {
  // If we just selected a value in this dropdown, wait for the end of its closing animation
  await $(`[formcontrolname=${id}] li[role=option]`).waitForExist({ reverse: true })

  const wrapper = $(`[formcontrolname=${id}] span[role=combobox]`)

  await wrapper.waitForExist()
  await wrapper.scrollIntoView({ block: 'center' })
  await wrapper.waitForClickable()
  await wrapper.click()

  // Long lists only render the visible options
  if (options.filter) {
    await $(`[formcontrolname=${id}] .p-select-filter`).setValue(valueLabel)

    // Get texts in a single call: options are rendered again while we type the filter
    await browser.waitUntil(() => {
      return browser.execute((selector, label) => {
        const items = Array.from(document.querySelectorAll(selector))

        return items.length !== 0 && items.every(e => e.textContent.includes(label))
      }, `[formcontrolname=${id}] li[role=option]`, valueLabel)
    })
  }

  const getOption = async () => {
    const options = await $$(`[formcontrolname=${id}] li[role=option]`).filter(async o => {
      const text = await o.getText()

      return text.trimStart().startsWith(valueLabel)
    })

    if (options.length === 0) return undefined

    return options[0]
  }

  await browser.waitUntil(async () => {
    const option = await getOption()
    if (!option) return false

    return option.isDisplayed()
  })

  return (await getOption()).click()
}

// waitForDisplayed() keeps the element found on the first try: if the element is rendered again by Angular,
// Firefox does not throw a stale element error, so it never becomes displayed.
// So find the element on each try instead
export function waitForDisplayedFresh (getElement: () => ChainablePromiseElement) {
  return browser.waitUntil(() => getElement().isDisplayed())
}

export async function findParentElement (
  el: ChainablePromiseElement,
  finder: (el: ChainablePromiseElement) => Promise<boolean>
) {
  if (await finder(el) === true) return el

  return findParentElement(el.parentElement(), finder)
}
