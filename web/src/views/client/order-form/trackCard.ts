export interface TrackCardImageOptions {
  qrDataUrl: string
  orderNo: string
  artistName: string
  brandName: string
  title: string
  orderNoLabel: string
  artistLabel: string
  scanPrompt: string
  privateNote: string
}

const CARD_WIDTH = 720
const CARD_HEIGHT = 1000

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  context.beginPath()
  context.moveTo(x + radius, y)
  context.lineTo(x + width - radius, y)
  context.arcTo(x + width, y, x + width, y + radius, radius)
  context.lineTo(x + width, y + height - radius)
  context.arcTo(x + width, y + height, x + width - radius, y + height, radius)
  context.lineTo(x + radius, y + height)
  context.arcTo(x, y + height, x, y + height - radius, radius)
  context.lineTo(x, y + radius)
  context.arcTo(x, y, x + radius, y, radius)
  context.closePath()
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('QR_IMAGE_LOAD_FAILED'))
    image.src = source
  })
}

function drawWrappedText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
) {
  const tokens = /\s/u.test(text) ? text.split(/(\s+)/u) : Array.from(text)
  const lines: string[] = []
  let line = ''
  for (const token of tokens) {
    const candidate = line + token
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line.trimEnd())
      line = token.trimStart()
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line.trimEnd())
  lines.slice(0, 3).forEach((content, index) => context.fillText(content, x, y + index * lineHeight, maxWidth))
}

async function renderTrackCardCanvas(options: TrackCardImageOptions): Promise<HTMLCanvasElement> {
  const qrImage = await loadImage(options.qrDataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('CANVAS_CONTEXT_UNAVAILABLE')

  context.fillStyle = '#f6f0e4'
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  roundedRect(context, 28, 28, CARD_WIDTH - 56, CARD_HEIGHT - 56, 20)
  context.fillStyle = '#fbf7ec'
  context.fill()
  context.strokeStyle = '#d8cbb4'
  context.lineWidth = 2
  context.stroke()

  roundedRect(context, 76, 78, 58, 58, 2)
  context.fillStyle = '#bc3a2b'
  context.fill()
  context.fillStyle = '#fbf7ec'
  context.font = '700 30px system-ui, sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText('绘', 105, 107)

  context.fillStyle = '#2b2622'
  context.textAlign = 'left'
  context.font = '700 26px system-ui, sans-serif'
  context.fillText(options.brandName, 154, 96, 470)
  context.fillStyle = '#715c4a'
  context.font = '600 34px system-ui, sans-serif'
  context.textAlign = 'center'
  context.fillText(options.title, CARD_WIDTH / 2, 218, 560)

  roundedRect(context, 204, 292, 312, 312, 16)
  context.fillStyle = '#ffffff'
  context.fill()
  context.strokeStyle = '#e7dece'
  context.lineWidth = 2
  context.stroke()
  context.drawImage(qrImage, 224, 312, 272, 272)

  context.fillStyle = '#715c4a'
  context.font = '500 21px system-ui, sans-serif'
  context.textAlign = 'center'
  context.fillText(options.scanPrompt, CARD_WIDTH / 2, 652, 580)

  context.textAlign = 'left'
  context.fillStyle = '#887967'
  context.font = '500 18px system-ui, sans-serif'
  context.fillText(options.orderNoLabel, 86, 716)
  context.fillStyle = '#2b2622'
  context.font = '700 32px system-ui, sans-serif'
  context.fillText(options.orderNo, 86, 762, 548)
  context.fillStyle = '#887967'
  context.font = '500 18px system-ui, sans-serif'
  context.fillText(options.artistLabel, 86, 814)
  context.fillStyle = '#2b2622'
  context.font = '600 24px system-ui, sans-serif'
  context.fillText(options.artistName, 86, 850, 548)

  context.setLineDash([7, 8])
  context.strokeStyle = '#d8cbb4'
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(86, 882)
  context.lineTo(634, 882)
  context.stroke()
  context.setLineDash([])

  context.fillStyle = '#bc3a2b'
  context.fillRect(86, 906, 4, 50)
  context.fillStyle = '#715c4a'
  context.textAlign = 'left'
  context.font = '500 17px system-ui, sans-serif'
  drawWrappedText(context, options.privateNote, 106, 922, 520, 24)

  return canvas
}

export async function createTrackCardPng(options: TrackCardImageOptions): Promise<Blob> {
  const canvas = await renderTrackCardCanvas(options)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('PNG_ENCODING_FAILED'))
    }, 'image/png')
  })
}

/** 生成高清查单卡 PNG DataURL，供微信/QQ 内置浏览器以 `<img>` 展示并长按保存到相册 */
export async function createTrackCardDataUrl(options: TrackCardImageOptions): Promise<string> {
  const canvas = await renderTrackCardCanvas(options)
  const dataUrl = canvas.toDataURL('image/png')
  if (!dataUrl || !dataUrl.startsWith('data:image/png')) {
    throw new Error('PNG_ENCODING_FAILED')
  }
  return dataUrl
}

export function trackCardFilename(orderNo: string): string {
  const safeOrderNo = Array.from(orderNo, (character) => {
    const code = character.charCodeAt(0)
    return '\\/:*?"<>|'.includes(character) || code <= 0x1f ? '-' : character
  })
    .join('')
    .trim()
    .slice(0, 64)
  return `Inkglean-track-card-${safeOrderNo || 'order'}.png`
}

export function downloadTrackCardPng(image: Blob, orderNo: string) {
  const url = URL.createObjectURL(image)
  const link = document.createElement('a')
  link.href = url
  link.download = trackCardFilename(orderNo)
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
