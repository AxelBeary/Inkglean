import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { cleanDb, seedArtist } from './setup.js'
import * as messages from '../src/features/guestbook/guestbook.service.js'
import { buildOgMeta, clearOgCache } from '../src/features/og/og-meta.service.js'
import { restoreArtistHome, setArtistBanned, takedownArtistHome } from '../src/features/compliance/compliance.service.js'

describe('处置后各入口同步生效', () => {
  beforeEach(() => {
    cleanDb()
    vi.stubEnv('DOMAIN', 'inkglean.example')
    clearOgCache()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    clearOgCache()
  })

  it('下架、恢复、封禁和解封立即更新已缓存的分享卡片', () => {
    const admin = seedArtist({ subdomain: 'moderator', qq_number: '10001' })
    const artist = seedArtist({ name: '墨鱼', subdomain: 'moyu', qq_number: '10002' })
    const title = () => buildOgMeta('moyu').title
    expect(title()).toContain('墨鱼')
    takedownArtistHome(artist.id, admin.id)
    expect(title()).not.toContain('墨鱼')
    restoreArtistHome(artist.id, admin.id)
    expect(title()).toContain('墨鱼')
    setArtistBanned(artist.id, true, admin.id)
    expect(title()).not.toContain('墨鱼')
    setArtistBanned(artist.id, false, admin.id)
    expect(title()).toContain('墨鱼')
  })

  it('已删除留言保留原始状态，批量审核只计仍可处理的留言', () => {
    const { id } = seedArtist({ subdomain: 'message-owner' })
    const deleted = messages.createMessage(id, '甲', '留言一')!
    const live = messages.createMessage(id, '乙', '留言二')!
    messages.adminDeleteMessage(deleted.id)
    expect(messages.approveMessage(id, deleted.id)).toBeNull()
    expect(messages.rejectMessage(id, deleted.id)).toBeNull()
    expect(messages.replyMessage(id, deleted.id, '已读')).toBeNull()
    expect(messages.bulkUpdateMessages(id, 'approve', [deleted.id, live.id])).toBe(1)
    expect(messages.getMessageById(deleted.id)).toMatchObject({ status: deleted.status, artist_reply: null })
    expect(messages.getMessageById(live.id)?.status).toBe('approved')
  })
})
