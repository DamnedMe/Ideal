import { test, expect } from './sql.fixture'

// The IDE text size / font settings apply to the whole application: sizes are
// named steps plus a custom px value, Nunito is the default family, the previous font stays
// selectable and a custom family can be added.

test('appearance settings: global font family and size ranges', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('settings', { exact: true }).click()
  // settings open on the remembered page: text size and fonts are on Appearance › Text and icons
  await page.getByRole('navigation', { name: 'settings pages' }).getByRole('button', { name: 'Text and icons' }).click()

  // the font select is the one containing the default Nunito option
  const fontSelect = page.locator('select', { has: page.locator('option[value="Nunito"]') })
  await expect(fontSelect).toBeVisible()
  await expect(fontSelect).toHaveValue('Nunito')

  // the font previously used by the IDE remains among the choices
  await expect(fontSelect.locator('option[value="JetBrains Mono"]')).toHaveCount(1)

  // sizes are named steps (no live slider): one click applies one size to the whole IDE
  const textSizes = page.getByRole('radiogroup', { name: 'text size' })
  const iconSizes = page.getByRole('radiogroup', { name: 'icon size' })
  await expect(textSizes.getByRole('radio')).toHaveCount(5)
  await expect(iconSizes.getByRole('radio')).toHaveCount(5)
  await expect(textSizes.getByRole('radio', { name: /^M ·/ })).toHaveAttribute('aria-checked', 'true')
  await expect(iconSizes.getByRole('radio', { name: /^L ·/ })).toHaveAttribute('aria-checked', 'true')
  const scale = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-text-scale').trim())
  const before = await scale()
  await textSizes.getByRole('radio', { name: /^XL ·/ }).click()
  await expect(textSizes.getByRole('radio', { name: /^XL ·/ })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(scale).not.toBe(before)
  await textSizes.getByRole('radio', { name: /^M ·/ }).click()
  await expect.poll(scale).toBe(before)

  // a custom size in px: applied on Enter, clamped to the range, no step marked
  const customText = page.getByLabel('text size custom')
  await customText.fill('17.5')
  await customText.press('Enter')
  await expect(customText).toHaveValue('17.5')
  await expect(textSizes.locator('[aria-checked="true"]')).toHaveCount(0)
  await customText.fill('99')
  await customText.press('Enter')
  await expect(customText).toHaveValue('30')
  await textSizes.getByRole('radio', { name: /^M ·/ }).click()
  await expect(customText).toHaveValue('')

  // selecting a family drives the whole document
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Nunito')
  await fontSelect.selectOption('JetBrains Mono')
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('JetBrains Mono')
  await fontSelect.selectOption('Nunito')

  // a custom family can be added, applied and removed
  const addInput = page.getByPlaceholder('font family')
  await addInput.fill('Georgia')
  await page.getByTitle('add and apply the font').click()
  await expect(fontSelect).toHaveValue('Georgia')
  await expect(fontSelect.locator('option[value="Georgia"]')).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Georgia')
  await page.getByTitle('remove Georgia').click()
  await expect(fontSelect.locator('option[value="Georgia"]')).toHaveCount(0)
  await expect(fontSelect).toHaveValue('Nunito')
})

// The Ideal style is the brand theme and the first-run default: Indaco when dark, Lavanda when
// light. It brings its own primary color (the user's one comes back with Classic) and marks <html>
// for its palette.
test('appearance settings: the Ideal style switches between Indaco and Lavanda', async ({ page }) => {
  await page.goto('/')
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-color').trim().toLowerCase())
  const bg = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim().toLowerCase())
  // first run: Ideal, dark (Indaco)
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'ideal')
  await expect.poll(accent).toBe('#8f91f8')
  await expect.poll(bg).toBe('#0d0e10')

  await page.getByTitle('settings', { exact: true }).click()
  await page.getByRole('navigation', { name: 'settings pages' }).getByRole('button', { name: 'Theme' }).click()
  // the primary color picker is replaced by the brand color
  await expect(page.locator('input[type="color"]')).toHaveCount(0)

  await page.getByRole('button', { name: 'light', exact: true }).click()
  await expect.poll(accent).toBe('#4f46e5')
  await expect.poll(bg).toBe('#f8f8f9')

  // Classic brings back the user's own primary color
  await page.getByRole('button', { name: 'classic', exact: true }).click()
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', 'ideal')
  await expect.poll(accent).toBe('#bc9ffe')
  await expect(page.locator('input[type="color"]')).toHaveCount(1)

  await page.getByRole('button', { name: 'Ideal', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'ideal')
  // the choice survives a restart
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('damnedide_settings') || '{}').themeStyle)).toBe('ideal')
  await page.getByRole('button', { name: 'dark', exact: true }).click()
})

test('appearance settings: one spacing drives every gap and splitter between the bento tiles', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('settings', { exact: true }).click()
  await page.getByRole('navigation', { name: 'settings pages' }).getByRole('button', { name: 'Theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-layout', 'bento')
  const shell = page.locator('[data-bento="shell"]')
  const spacing = () => shell.evaluate(el => { const s = getComputedStyle(el); return `${s.paddingTop} ${s.rowGap}` })
  // first run: narrow
  await expect.poll(spacing).toBe('8px 8px')

  const choices = page.getByTestId('bento-gap')
  for (const [label, px] of [['wide', 18], ['very narrow', 4], ['default spacing', 12], ['narrow', 8]] as const) {
    await choices.getByRole('button', { name: label, exact: true }).click()
    await expect.poll(spacing).toBe(`${px}px ${px}px`)
    // the splitters are the gap too
    const splitters = page.locator('[data-bento="splitter"][style*="col-resize"]')
    if (await splitters.count()) await expect.poll(() => splitters.first().evaluate(el => getComputedStyle(el).width)).toBe(`${px}px`)
  }
  await choices.getByRole('button', { name: 'wide', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('damnedide_settings') || '{}').bentoGap)).toBe('lg')

  // the classic layout hides the choice (it has no gaps)
  await page.getByRole('button', { name: 'disabled', exact: true }).click()
  await expect(page.getByTestId('bento-gap')).toHaveCount(0)
  await page.getByRole('button', { name: 'enabled', exact: true }).click()
  await page.getByTestId('bento-gap').getByRole('button', { name: 'narrow', exact: true }).click()
})
