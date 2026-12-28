import { configure, resetConfiguration } from '@zip.js/zip.js/lib/zip-core-native.js'

/** 并发安全引用计数：任意读包在途时保持 1KB 限流块，全部结束后才恢复默认块，避免并发读互相提前复位或拖慢写包。 */
let activeBoundedReaders = 0

export async function withBoundedZipRead<T>(fn: () => Promise<T>): Promise<T> {
  if (activeBoundedReaders === 0) {
    configure({ chunkSize: 1024 })
  }
  activeBoundedReaders += 1
  try {
    return await fn()
  } finally {
    activeBoundedReaders = Math.max(0, activeBoundedReaders - 1)
    if (activeBoundedReaders === 0) {
      resetConfiguration()
    }
  }
}

export function activeBoundedZipReaderCount(): number {
  return activeBoundedReaders
}
