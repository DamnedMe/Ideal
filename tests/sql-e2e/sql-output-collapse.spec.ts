import { Page } from '@playwright/test'
import { test, expect, openMockTables } from './sql.fixture'

async function selectTopRows(page: Page) {
  await page.getByLabel('table dbo.MassiveRows').click({ button: 'right' })
  await page.getByText('select top 1000 rows', { exact: true }).click()
}

const shot = (name: string) => process.env.SQL_OUTPUT_SHOTS ? { path: `${process.env.SQL_OUTPUT_SHOTS}/${name}.png` } : undefined

test('the query output stays a thin bar until the first run, then opens and can be collapsed', async ({ page }) => {
  const output = page.getByRole('region', { name: 'SQL query output' })
  const toggle = page.getByTestId('sql-output-collapse')

  // never run: only the tab bar, the editor takes the rest
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(output.getByRole('tabpanel')).toHaveCount(0)
  expect((await output.boundingBox())!.height).toBeLessThanOrEqual(40)
  const opts = shot('1-idle'); if (opts) await page.screenshot(opts)

  // the chevron opens it even before a run
  await toggle.click()
  await expect(output.getByRole('tabpanel', { name: 'Results' })).toBeVisible()
  await toggle.click()
  await expect(output.getByRole('tabpanel')).toHaveCount(0)

  await openMockTables(page)
  await selectTopRows(page)
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('sql-query-progress')).toContainText(/Completed/)
  expect((await output.boundingBox())!.height).toBeGreaterThan(150)
  const opts2 = shot('2-after-run'); if (opts2) await page.screenshot(opts2)

  // collapsed by hand: a tab click brings it back, the next run too
  await toggle.click()
  await expect(output.getByRole('tabpanel')).toHaveCount(0)
  const opts3 = shot('3-collapsed'); if (opts3) await page.screenshot(opts3)
  await output.getByRole('tab', { name: /Messages/ }).click()
  await expect(output.getByRole('tabpanel', { name: 'Messages' })).toBeVisible()
  await toggle.click()
  await expect(output.getByRole('tabpanel')).toHaveCount(0)
  await selectTopRows(page)
  await expect(output.getByRole('tabpanel', { name: 'Results' })).toBeVisible()
})
