import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { resolvePortalRouteAccess } from '../src/portalRouteGuard.mjs'

const ROOT = resolve(new URL('..', import.meta.url).pathname)

test('Video education catalog references existing MP4 videos and poster images in public/videos/', () => {
  const catalogSrc = readFileSync(resolve(ROOT, 'src/videoEducationCatalog.ts'), 'utf8')
  const videoMatches = [...catalogSrc.matchAll(/videoUrl:\s*'(\/videos\/[^']+\.mp4)'/g)].map(m => m[1])
  const posterMatches = [...catalogSrc.matchAll(/posterUrl:\s*'(\/videos\/[^']+\.jpg)'/g)].map(m => m[1])

  assert.equal(videoMatches.length, 2, 'Expected 2 educational MP4 videos in catalog')
  assert.equal(posterMatches.length, 2, 'Expected 2 poster thumbnails in catalog')

  for (const rel of [...videoMatches, ...posterMatches]) {
    const abs = resolve(ROOT, 'public', rel.replace(/^\/+/, ''))
    assert.ok(existsSync(abs), `Missing static media asset: ${abs}`)
    assert.ok(statSync(abs).size > 10_000, `Asset unexpectedly small: ${abs}`)
  }
})

test('VideoEducationWorkspace provides HTML5 player, selection cards, and download capability', () => {
  const src = readFileSync(resolve(ROOT, 'src/VideoEducationWorkspace.tsx'), 'utf8')
  assert.match(src, /<video[\s\S]*controls[\s\S]*playsInline/)
  assert.match(src, /handleDownload/)
  assert.match(src, /download=\{/)
  assert.match(src, /Dashboard Edukasi Video/)
  assert.match(src, /VIDEO_EDUCATION_CATALOG/)
})

test('navigationMap, NativeSidebarPortal, and portalRouteGuard wire edukasi-video cleanly', () => {
  const navSrc = readFileSync(resolve(ROOT, 'src/navigationMap.ts'), 'utf8')
  const portalSrc = readFileSync(resolve(ROOT, 'src/NativeSidebarPortal.tsx'), 'utf8')

  assert.match(navSrc, /export const NAV_EDUCATION_ITEM/)
  assert.match(navSrc, /id:\s*'edukasi-video'/)
  assert.match(portalSrc, /import VideoEducationWorkspace from '\.\/VideoEducationWorkspace'/)
  assert.match(portalSrc, /<VideoEducationWorkspace offline=\{offline\}\/>/)

  const access = resolvePortalRouteAccess('edukasi-video', {
    role: 'mandor_spray',
    offline: false,
    allowedIds: ['qc/spray', 'edukasi-video'],
  })
  assert.equal(access.allowed, true)
  assert.equal(access.targetId, 'edukasi-video')
})
