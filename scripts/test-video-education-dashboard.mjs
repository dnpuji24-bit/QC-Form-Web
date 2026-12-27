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

  assert.equal(videoMatches.length, 7, 'Expected 7 educational MP4 videos in catalog')
  assert.equal(posterMatches.length, 7, 'Expected 7 poster thumbnails in catalog')
  assert.match(catalogSrc, /'Pemupukan'/, 'Expected Pemupukan category in video education catalog')
  assert.match(catalogSrc, /'Kalibrasi Semprot'/, 'Expected Kalibrasi Semprot category in video education catalog')
  assert.match(catalogSrc, /'Hama & Penyakit'/, 'Expected Hama & Penyakit category in video education catalog')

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

test('video-education.css keeps header compact and fits 9:16 video player and typography inside viewport', () => {
  const css = readFileSync(resolve(ROOT, 'src/video-education.css'), 'utf8')
  assert.match(css, /\.edu-video-header\s*\{[\s\S]*padding:\s*12px 16px/)
  assert.match(css, /\.edu-video-header h2\s*\{[\s\S]*font-size:\s*clamp\(16px,\s*1\.8vw,\s*20px\)/)
  assert.match(css, /\.edu-video-stage\s*\{[\s\S]*scroll-margin-top:\s*76px/)
  assert.match(css, /\.edu-player-shell\s*\{[\s\S]*calc\(\(100dvh - 140px\) \* 9 \/ 16\)[\s\S]*max-height:/)
  assert.match(css, /\.edu-stage-details h3\s*\{[\s\S]*font-size:\s*clamp\(16px,\s*1\.55vw,\s*19px\)/)
  assert.match(css, /\.edu-stage-summary\s*\{[\s\S]*font-size:\s*12\.5px/)
  assert.match(css, /\.edu-keypoints-list\s*\{[\s\S]*font-size:\s*12\.5px/)
})
