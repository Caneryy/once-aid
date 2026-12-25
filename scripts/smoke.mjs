/**
 * Drives the built site in a real browser against testnet.
 * Needs Playwright and `npx vite preview` running: `node scripts/smoke.mjs <url> [screenshot dir]`.
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')

const [url, shots] = process.argv.slice(2)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
const shot = (name, fullPage = false) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage })

try {
  await page.goto(url)
  await shot('1-start')
  const t0 = Date.now()
  await page.getByRole('button', { name: 'Open the desks' }).click()
  await page.getByText('is open. Each person').waitFor({ timeout: 90_000 })
  console.log(`setup ${(Date.now() - t0) / 1000}s`)

  const pay = async (desk, person, expected) => {
    const form = page.getByRole('form', { name: `${desk} desk` })
    await form.getByRole('button', { name: person }).click()
    const t = Date.now()
    await form.getByRole('button', { name: 'Check and pay' }).click()
    await form.locator('.slip, .error').waitFor({ timeout: 60_000 })
    const text = await form.locator('.result').innerText()
    console.log(`${desk} → ${person}: ${text.replace(/\s+/g, ' ')} (${(Date.now() - t) / 1000}s)`)
    assert.match(text, expected)
  }
  await pay('North Relief', 'Amina', /Paid 60 XLM/)
  await pay('Harbour Aid', 'Amina', /Paid 40 XLM[\s\S]*20 XLM is over/)
  await pay('Harbour Aid', 'Amina', /Already helped/)
  await pay('North Relief', 'Yusuf', /Paid 60 XLM/)
  assert.match(await page.locator('.saved').innerText(), /80 XLM/)
  await page.waitForTimeout(700)
  await shot('2-demo')

  await page.getByRole('button', { name: 'Crack a hashed ID' }).click()
  await page.locator('.found').waitFor({ timeout: 40_000 })
  console.log((await page.locator('.crack').innerText()).replace(/\s+/g, ' '))
  await shot('3-full', true)

  await page.setViewportSize({ width: 390, height: 844 })
  await shot('4-mobile', true)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.equal(overflow, 0, 'no sideways scrolling on a phone')
  assert.deepEqual(problems, [])
  console.log('smoke test passed')
} finally {
  await browser.close()
}
