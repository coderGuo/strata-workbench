import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const base = process.env.STRATA_URL || 'http://127.0.0.1:8000'
const browser = await chromium.launch({
  ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--single-process', '--use-gl=angle',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
const errors = []
page.on('pageerror', error => { errors.push(error.message); console.error(error) })
page.on('response', response => {
  if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
})
await mkdir('test-output', { recursive: true })
try {
  await page.goto(base)
  await page.getByRole('heading', { name: '城市基坑开挖' }).waitFor()
  await page.getByText('视口就绪', { exact: true }).waitFor()
  await page.locator('.vtk-host canvas').waitFor()
  await page.screenshot({ path: 'test-output/workbench.png' })
  assert.equal(await page.locator('.viewport-alert').count(), 0)
  const canvas = page.locator('.vtk-host canvas')
  const raster = (await canvas.screenshot()).toString('base64')
  const visiblePixels = await page.evaluate(async encoded => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + encoded
    await image.decode()
    const layer = document.createElement('canvas')
    layer.width = image.width
    layer.height = image.height
    const ctx = layer.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, layer.width, layer.height).data
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 140 && pixels[i + 1] < 170 && pixels[i + 2] > pixels[i] + 18) count++
    }
    return count
  }, raster)
  assert.ok(visiblePixels > 6000, 'the WebGL scene should contain rendered mesh pixels')
  await page.getByRole('button', { name: '测距', exact: true }).click()
  const extent = await canvas.boundingBox()
  await canvas.click({ position: { x: extent.width * .43, y: extent.height * .48 } })
  await page.getByText('已选择 1 / 2 点', { exact: true }).waitFor()
  await canvas.click({ position: { x: extent.width * .56, y: extent.height * .56 } })
  await page.locator('.measurement').filter({ hasText: /\d+\.?\d* m/ }).waitFor()
  await page.getByRole('button', { name: '清除测距' }).click()

  await page.getByRole('button', { name: '切到 S0 地应力平衡' }).click()
  await page.getByText('视口就绪', { exact: true }).waitFor()
  assert.equal(await page.locator('.object-row.unavailable').count(), 2)
  await page.getByRole('button', { name: '切到 S6 第三层开挖' }).click()
  await page.getByText('视口就绪', { exact: true }).waitFor()
  await page.getByRole('button', { name: '切片', exact: true }).click()
  await page.getByRole('button', { name: '应用切片' }).click()
  await page.getByText('视口就绪', { exact: true }).waitFor()
  await page.screenshot({ path: 'test-output/section.png' })

  await page.getByRole('button', { name: '探针', exact: true }).click()
  await page.getByRole('spinbutton', { name: '坐标 Z' }).fill('-10')
  await page.getByRole('button', { name: '读取结果' }).click()
  await page.getByText('节点插值', { exact: true }).waitFor()
  assert.match(await page.locator('.probe-number').textContent(), /4\.29265/)
  await page.getByRole('button', { name: '阶段曲线' }).click()
  await page.getByRole('img', { name: 'Result across stages' }).waitFor()
  const csvPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出曲线 CSV' }).click()
  const csv = await csvPromise
  await csv.saveAs('test-output/history.csv')
  assert.match(await readFile('test-output/history.csv', 'utf8'), /"S10"/)
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '对比', exact: true }).click()
  await page.getByRole('combobox', { name: '对比阶段' }).selectOption('10')
  await page.getByText('正在加载 S10', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.viewport-frame canvas').count(), 2)
  await page.screenshot({ path: 'test-output/compare.png' })

  await page.getByRole('button', { name: '导出', exact: true }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出视图 PNG' }).click()
  const png = await downloadPromise
  await png.saveAs('test-output/view.png')
  assert.ok((await readFile('test-output/view.png')).length > 10000)

  await page.getByRole('button', { name: '保存视图' }).click()
  await page.getByRole('button', { name: '切到 S10 最后一层开挖' }).click()
  await page.getByRole('button', { name: '打开算例' }).click()
  await page.getByRole('button', { name: '恢复保存的视图' }).click()
  await page.getByText('视口就绪', { exact: true }).waitFor()
  assert.match(await page.locator('.stage-current').textContent(), /S6/)

  await page.getByRole('button', { name: '打开算例' }).click()
  await page.getByRole('button', { name: /地下水抽水降深/ }).click()
  await page.getByRole('heading', { name: '地下水抽水降深' }).waitFor()
  await page.getByText('视口就绪', { exact: true }).waitFor()
  assert.equal(await page.getByRole('combobox', { name: '结果变量' }).inputValue(), 'point:hydraulic_head')
  await page.getByRole('button', { name: '矢量与流线' }).click()
  await page.getByRole('button', { name: '应用箭头' }).click()
  await page.getByText('矢量箭头 · 达西流速', { exact: true }).waitFor()
  await page.screenshot({ path: 'test-output/groundwater-arrows.png' })
  await page.getByRole('button', { name: '流线', exact: true }).click()
  await page.getByRole('combobox', { name: '布种方式' }).selectOption('disk')
  await page.getByRole('spinbutton', { name: '圆盘中心 X' }).fill('200')
  await page.getByRole('button', { name: '生成流线' }).click()
  await page.getByText('当前参数未生成矢量图形', { exact: true }).waitFor()
  await page.getByRole('spinbutton', { name: '圆盘中心 X' }).fill('-12')
  await page.getByRole('button', { name: '生成流线' }).click()
  await page.getByText('流线 · 达西流速', { exact: true }).waitFor()
  await page.getByRole('button', { name: '切到 T5 抽水后 30 天' }).click()
  await page.getByText('流线 · 达西流速', { exact: true }).waitFor()
  await page.getByRole('button', { name: '隐藏 含水层', exact: true }).click()
  await page.getByText('流线 · 达西流速', { exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '显示 含水层', exact: true }).click()
  await page.getByText('流线 · 达西流速', { exact: true }).waitFor()
  await page.screenshot({ path: 'test-output/groundwater-streamlines.png' })
  await page.getByRole('button', { name: '保存视图' }).click()
  await page.getByRole('button', { name: '移除', exact: true }).click()
  await page.getByRole('button', { name: '打开算例' }).click()
  await page.getByRole('button', { name: '恢复保存的视图' }).click()
  await page.getByText('流线 · 达西流速', { exact: true }).waitFor()
  await page.getByRole('button', { name: '对比', exact: true }).click()
  await page.getByRole('combobox', { name: '对比阶段' }).selectOption('0')
  await page.locator('.comparison').getByText('流线 · 达西流速', { exact: true }).waitFor()
  await page.getByRole('button', { name: '对比', exact: true }).click()
  await page.getByRole('button', { name: '探针', exact: true }).click()
  await page.getByRole('button', { name: '读取结果' }).click()
  await page.getByText('节点插值', { exact: true }).waitFor()
  await page.getByRole('button', { name: '阶段曲线' }).click()
  await page.getByText('Time (d)', { exact: true }).waitFor()
  const groundwaterCsvPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出曲线 CSV' }).click()
  const groundwaterCsv = await groundwaterCsvPromise
  const groundwaterData = await readFile(await groundwaterCsv.path(), 'utf8')
  assert.match(groundwaterData, /"TimeUnit"/)
  assert.match(groundwaterData, /"T5","30",[^\r\n]*,"d"/)
  await page.getByRole('button', { name: '关闭', exact: true }).click()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-output/mobile.png' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'mobile layout overflows')
  assert.deepEqual(errors, [])
  console.log('Passed: excavation workflows, groundwater fields and vector overlays, seed placement, stage updates, visibility, save/restore, and narrow viewport.')
} catch (error) {
  await page.screenshot({ path: 'test-output/failure.png' })
  console.error(await page.locator('body').innerText())
  throw error
} finally {
  await browser.close()
}
