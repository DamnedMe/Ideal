import { test, expect } from './sql.fixture'

// Switching theme (status bar toggle) must be immediate, with animations on as well:
// the View Transition used for the cross-fade must not wait for a frame inside its
// update callback (Chromium pauses rendering there and only resumes after a 4 s timeout).

for (const motion of ['smooth', 'off'] as const) {
  test(`theme switch is immediate (animations ${motion})`, async ({ page }) => {
    await page.addInitScript((m) => {
      const s = JSON.parse(localStorage.getItem('damnedide_settings') || '{}')
      Object.assign(s, { theme: 'dark', motion: m })
      localStorage.setItem('damnedide_settings', JSON.stringify(s))
    }, motion)
    await page.goto('/')
    const toggle = page.getByTitle('switch to light', { exact: true })
    await expect(toggle).toBeVisible()

    for (const target of ['light', 'dark', 'light']) {
      const ms = await page.evaluate(async (target) => {
        const btn = document.querySelector('[data-tip-desc="toggle between the dark and light theme"]') as HTMLElement
        const t0 = performance.now()
        btn.click()
        while (document.documentElement.dataset.theme !== target) await new Promise(r => setTimeout(r, 0))
        // the frame with the new theme is painted
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return performance.now() - t0
      }, target)
      expect(ms, `switch to ${target}`).toBeLessThan(1000)
      // no per-element colour transitions left running after the swap
      await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-theme-swap'))).toBe(false)
    }
  })
}
