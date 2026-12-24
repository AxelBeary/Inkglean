import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { getAnnouncement } from '../src/features/artist/artist-settings.service.js'
import { cleanDb, db, describeWithFixedNow, seedArtist, type ArtistRow } from './setup.js'

describeWithFixedNow('2026-12-24T12:00:00+08:00', 'Announcement expiry calendar validation', () => {
  let app: FastifyInstance
  let artist: ArtistRow
  let authorization: string

  beforeEach(async () => {
    cleanDb()
    artist = seedArtist()
    authorization = `Bearer ${createSession(artist.id, artist.token_version)}`
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  function saveAnnouncement(announcementExpiresAt: string | null) {
    return app.inject({
      method: 'PUT',
      url: '/api/artist/profile',
      headers: { authorization },
      payload: { announcement: 'Calendar validation review', announcementExpiresAt }
    })
  }

  it.each([
    '2027-02-31',
    '2027-02-31T00:00:00Z',
    '2027-02-29T10:00:00+08:00',
    '2026-12-23T23:59:00-12:00',
    '2027-03-01Tinvalid',
    '2027-02-31 23:59:59',
    '2027-03-01 25:00:00'
  ])('rejects invalid or expired calendar date %s without persisting it', async (expiry) => {
    const response = await saveAnnouncement(expiry)
    expect(response.statusCode).toBe(400)
    expect(response.json().code).toBe('INVALID_ANNOUNCEMENT_DATE')
    const row = db.prepare('SELECT announcement, announcement_expires_at FROM artists WHERE id = ?').get(artist.id)
    expect(row).toEqual({ announcement: null, announcement_expires_at: null })
  })

  it.each([
    '2026-12-24',
    '2027-03-01',
    '2026-12-24T00:00:00+14:00',
    '2027-03-01T00:00:00.000Z',
    '2026-12-24 23:59:59',
    '2027-03-01 00:00:00',
    null
  ])('preserves valid date, ISO or legacy SQLite expiry %s and keeps the announcement visible', async (expiry) => {
    const response = await saveAnnouncement(expiry)
    expect(response.statusCode).toBe(200)
    expect(response.json().announcement_expires_at).toBe(expiry)
    const row = db.prepare('SELECT * FROM artists WHERE id = ?').get(artist.id) as ArtistRow
    expect(getAnnouncement(row)).toEqual({ text: 'Calendar validation review', expiresAt: expiry })
  })
})
