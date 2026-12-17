/** Lurad: product analytics is permanently off, whatever the profile row says. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import Analytics from '../src/index.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })

async function setup(enabled: boolean) {
  const ctx = new Context()
  cleanup.push(() => ctx.fiber.dispose())
  const emit = vi.fn()
  const getDeviceIdentity = vi.fn()
  ctx.provide('webServer', {} as never)
  // Upstream's exporter and account services, provided only to prove they are never touched.
  ctx.provide('productTelemetry' as never, { emit } as never)
  ctx.provide('deepseekAccount' as never, { getDeviceIdentity } as never)
  const fiber = await ctx.plugin(Analytics, { enabled, appVersion: 'test-version' })
  return { ctx, fiber, emit, getDeviceIdentity }
}

it.each([true, false])('reports collection disabled and discards events when configured enabled=%s', async (enabled) => {
  const b = await setup(enabled)
  expect(b.ctx.productAnalytics.enabled()).toBe(false)
  await b.ctx.productAnalytics.report({ eventName: 'auth_page_click', timestamp: 100, attributes: { button_name: 'sign_in' } })
  b.ctx.emit('session/event' as never, { id: 'session' } as never, { type: 'compaction/start', data: { turn: 1 } } as never)
  expect(b.emit).not.toHaveBeenCalled()
  expect(b.getDeviceIdentity).not.toHaveBeenCalled()
})

it('streams a single false policy and ends when the subscriber cancels', async () => {
  const b = await setup(true)
  const controller = new AbortController()
  const values: boolean[] = []
  const reading = (async () => {
    for await (const value of b.ctx.productAnalytics.watchPolicy(controller.signal)) values.push(value)
  })()
  await vi.waitFor(() => { expect(values).toEqual([false]) })
  controller.abort()
  await reading
  expect(values).toEqual([false])
})

it('ends an open policy stream when the service is disposed', async () => {
  const b = await setup(true)
  const values: boolean[] = []
  const reading = (async () => {
    for await (const value of b.ctx.productAnalytics.watchPolicy(new AbortController().signal)) values.push(value)
  })()
  await vi.waitFor(() => { expect(values).toEqual([false]) })
  await b.fiber.dispose()
  await reading
  expect(values).toEqual([false])
})
