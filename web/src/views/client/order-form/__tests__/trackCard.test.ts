import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTrackCardPng, trackCardFilename } from '../trackCard'

afterEach(() => vi.unstubAllGlobals())

describe('anonymous order tracking card', () => {
  it('uses a filesystem-safe filename and falls back when the order number is empty', () => {
    expect(trackCardFilename(' /A:B?C*D"E<F>G|H\\I ')).toBe('Inkglean-track-card--A-B-C-D-E-F-G-H-I.png')
    expect(trackCardFilename('\u0001A\u001f')).toBe('Inkglean-track-card--A-.png')
    expect(trackCardFilename('')).toBe('Inkglean-track-card-order.png')
    expect(trackCardFilename('A'.repeat(80))).toBe(`Inkglean-track-card-${'A'.repeat(64)}.png`)
  })

  it('prints the order identity and private-handling reminder without printing the credential', async () => {
    const printedText: string[] = []
    const drawingContext = {
      beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), arcTo: vi.fn(), closePath: vi.fn(),
      fill: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(), drawImage: vi.fn(), setLineDash: vi.fn(),
      measureText: (value: string) => ({ width: value.length * 8 }),
      fillText: (value: string) => printedText.push(value),
      textAlign: 'left', textBaseline: 'alphabetic', fillStyle: '', strokeStyle: '', lineWidth: 1, font: ''
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawingContext as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['png'], { type: 'image/png' }))
    })

    class LoadedImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) { queueMicrotask(() => this.onload?.()) }
    }
    vi.stubGlobal('Image', LoadedImage)

    const credential = 'private-tracking-credential'
    const image = await createTrackCardPng({
      qrDataUrl: `data:image/png;base64,${credential}`,
      orderNo: 'IG-045',
      artistName: '松烟',
      brandName: '拾绘 · 私密查单卡',
      title: '订单进度',
      orderNoLabel: '订单号',
      artistLabel: '画师',
      scanPrompt: '扫码查看订单进度',
      privateNote: '此卡含私密查单凭证，请保存好，勿公开分享。'
    })

    expect(image.type).toBe('image/png')
    expect(drawingContext.drawImage).toHaveBeenCalledOnce()
    expect(printedText.join(' ')).toContain('IG-045')
    expect(printedText.join(' ')).toContain('勿公开分享')
    expect(printedText.join(' ')).not.toContain(credential)
  })
})
