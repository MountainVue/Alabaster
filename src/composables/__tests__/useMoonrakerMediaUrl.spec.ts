import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useMoonrakerDownload } from '@/composables/useMoonrakerDownload'
import { useMoonrakerMediaUrl } from '@/composables/useMoonrakerMediaUrl'
import { useMoonrakerStore } from '@/stores/moonraker'
import { usePrintersStore } from '@/stores/printers'

const video = 'http://printer.local/server/files/timelapse/vase.mp4'

function logIn(): void {
  const printers = usePrintersStore()
  printers.addPrinter('ws://printer.local/websocket')
  printers.setRefreshToken(printers.activeEntry!.id, 'refresh')
}

beforeEach(() => {
  window.localStorage.clear()
  setActivePinia(createPinia())
})

describe('useMoonrakerMediaUrl', () => {
  it('leaves the URL alone, at once, where nobody is logged in', () => {
    const { url } = effectScope().run(() => useMoonrakerMediaUrl(() => video))!
    expect(url.value).toBe(video)
  })

  it('carries a token when logged in, and keeps it until playback fails', async () => {
    logIn()
    const moonraker = useMoonrakerStore()
    const rpc = vi.spyOn(moonraker, 'accessToken').mockResolvedValue('first')
    const { url, renew } = effectScope().run(() => useMoonrakerMediaUrl(() => video))!
    await flushPromises()
    expect(url.value).toBe(`${video}?access_token=first`)

    rpc.mockResolvedValue('second')
    await nextTick()
    expect(url.value).toBe(`${video}?access_token=first`)
    await renew()
    expect(url.value).toBe(`${video}?access_token=second`)
  })

  it('keeps the token out of images Moonraker serves to anyone', async () => {
    logIn()
    const image = 'http://printer.local/server/files/config/mesh.png?t=1'
    const { url } = effectScope().run(() => useMoonrakerMediaUrl(() => image))!
    await flushPromises()
    expect(url.value).toBe(image)
  })

  it('ignores a token that arrives after the file changed', async () => {
    logIn()
    const moonraker = useMoonrakerStore()
    let answer: (token: string) => void = () => {}
    vi.spyOn(moonraker, 'accessToken').mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    )
    const file = ref<string | null>(video)
    const { url } = effectScope().run(() => useMoonrakerMediaUrl(() => file.value))!
    file.value = null
    await nextTick()
    answer('late')
    await flushPromises()
    expect(url.value).toBeNull()
  })
})

describe('useMoonrakerDownload', () => {
  it('uses a single-use token when logged in, and none otherwise', async () => {
    const moonraker = useMoonrakerStore()
    const rpc = vi.spyOn(moonraker, 'rpcCall').mockResolvedValue('ONESHOT' as never)
    const opened: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      opened.push(this.href)
    })
    const { download } = useMoonrakerDownload()

    await download(video, 'vase.mp4')
    expect(rpc).not.toHaveBeenCalled()
    logIn()
    await download(video, 'vase.mp4')
    expect(opened).toEqual([video, `${video}?token=ONESHOT`])
    click.mockRestore()
  })
})
