import { useMemo, useRef, useState } from 'react'
import {
  VIDEO_EDUCATION_CATALOG,
  VIDEO_EDUCATION_CATEGORIES,
  type VideoEducationCategory,
  type VideoEducationItem,
} from './videoEducationCatalog'
import './video-education.css'

type CategoryFilter = 'Semua' | VideoEducationCategory

export default function VideoEducationWorkspace({ offline = false }: { offline?: boolean }) {
  const [selectedId, setSelectedId] = useState<string>(() => VIDEO_EDUCATION_CATALOG[0]?.id ?? '')
  const [category, setCategory] = useState<CategoryFilter>('Semua')
  const [searchQuery, setSearchQuery] = useState('')
  const [downloadingId, setDownloadingId] = useState('')
  const [playerError, setPlayerError] = useState('')
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const stageRef = useRef<HTMLElement | null>(null)

  const selectedVideo: VideoEducationItem | undefined = useMemo(
    () => VIDEO_EDUCATION_CATALOG.find(item => item.id === selectedId) ?? VIDEO_EDUCATION_CATALOG[0],
    [selectedId],
  )

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('id-ID')
    return VIDEO_EDUCATION_CATALOG.filter(item => {
      if (category !== 'Semua' && item.category !== category) return false
      if (!q) return true
      const haystack = [item.title, item.subtitle, item.summary, item.category, ...item.tags]
        .join(' ')
        .toLocaleLowerCase('id-ID')
      return haystack.includes(q)
    })
  }, [category, searchQuery])

  function selectAndPlay(item: VideoEducationItem) {
    setPlayerError('')
    const isSame = item.id === selectedVideo?.id
    setSelectedId(item.id)
    stageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    window.setTimeout(() => {
      const el = videoRef.current
      if (!el) return
      if (!isSame) el.load()
      void el.play().catch(() => {
        // Browser may require a direct play tap on the video control.
      })
    }, 60)
  }

  async function handleDownload(item: VideoEducationItem) {
    if (downloadingId) return
    setDownloadingId(item.id)
    try {
      const response = await fetch(item.videoUrl)
      if (!response.ok) throw new Error('Video belum dapat diunduh.')
      const blob = await response.blob()
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = item.downloadFilename
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000)
    } catch {
      // Fallback to native browser anchor download.
      const link = document.createElement('a')
      link.href = item.videoUrl
      link.download = item.downloadFilename
      link.rel = 'noopener'
      document.body.appendChild(link)
      link.click()
      link.remove()
    } finally {
      setDownloadingId('')
    }
  }

  return (
    <section className="edu-video-workspace" aria-label="Dashboard Edukasi Video">
      <header className="edu-video-header">
        <div>
          <div className="eyebrow">MATERI EDUKASI LAPANGAN</div>
          <h2>Dashboard Edukasi Video</h2>
          <p>
            Pilih video edukasi untuk diputar langsung sebagai bahan briefing tim kebun tebu, atau unduh file MP4 untuk dibagikan dan ditonton saat di lapangan.
          </p>
        </div>
        <div className="edu-video-stats">
          <span className="edu-stat-pill">{VIDEO_EDUCATION_CATALOG.length} Video Tersedia</span>
          <span className="edu-stat-pill">Format 9:16 • MP4</span>
        </div>
      </header>

      {offline && (
        <div className="edu-offline-note" role="status">
          Mode offline terdeteksi. Pemutaran dan unduhan video membutuhkan koneksi internet kecuali file sudah diunduh sebelumnya ke perangkat Anda.
        </div>
      )}

      {selectedVideo && (
        <section ref={stageRef} className="edu-video-stage" aria-label="Pemutar video edukasi terpilih">
          <div className="edu-player-shell">
            <video
              key={selectedVideo.id}
              ref={videoRef}
              className="edu-player-video"
              src={selectedVideo.videoUrl}
              poster={selectedVideo.posterUrl}
              controls
              playsInline
              preload="metadata"
              onError={() =>
                setPlayerError('Video belum dapat diputar. Pastikan koneksi internet aktif atau coba unduh langsung file MP4.')
              }
            >
              Browser Anda tidak mendukung pemutar video HTML5.
            </video>
          </div>

          <div className="edu-stage-details">
            <div className="edu-meta-row">
              <span className="edu-badge">{selectedVideo.category}</span>
              <span className="edu-badge is-secondary">Durasi {selectedVideo.durationLabel}</span>
              <span className="edu-badge is-secondary">Ukuran {selectedVideo.fileSizeLabel}</span>
            </div>

            <h3>{selectedVideo.title}</h3>
            <p className="edu-stage-summary">{selectedVideo.summary}</p>

            {playerError && (
              <div className="edu-offline-note" role="alert">
                {playerError}
              </div>
            )}

            <div className="edu-keypoints-box">
              <h4>Ringkasan Poin Penting</h4>
              <ul className="edu-keypoints-list">
                {selectedVideo.keyPoints.map((point, index) => (
                  <li key={index}>{point}</li>
                ))}
              </ul>
            </div>

            <div className="edu-stage-actions">
              <button
                type="button"
                className="edu-btn-primary"
                disabled={downloadingId === selectedVideo.id}
                onClick={() => void handleDownload(selectedVideo)}
              >
                {downloadingId === selectedVideo.id ? 'Menyiapkan Unduhan…' : `⬇ Download Video (${selectedVideo.fileSizeLabel})`}
              </button>
              <a
                className="edu-btn-secondary"
                href={selectedVideo.videoUrl}
                download={selectedVideo.downloadFilename}
                target="_blank"
                rel="noopener noreferrer"
              >
                Buka File MP4 ↗
              </a>
            </div>
          </div>
        </section>
      )}

      <div className="edu-library-controls">
        <div className="edu-filter-pills" role="tablist" aria-label="Filter kategori video edukasi">
          {VIDEO_EDUCATION_CATEGORIES.map(cat => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={category === cat}
              className={'edu-filter-pill' + (category === cat ? ' is-active' : '')}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <input
          type="search"
          className="edu-search-input"
          aria-label="Cari video edukasi"
          placeholder="Cari topik, misal: glifosat, WALES, SC…"
          value={searchQuery}
          onChange={event => setSearchQuery(event.target.value)}
        />
      </div>

      {filteredVideos.length === 0 ? (
        <div className="edu-empty-state" role="status">
          Tidak ada video edukasi yang cocok dengan kata kunci <strong>“{searchQuery}”</strong>.
        </div>
      ) : (
        <div className="edu-card-grid" aria-label="Daftar pilihan video edukasi">
          {filteredVideos.map(item => {
            const isSelected = item.id === selectedVideo?.id
            return (
              <article key={item.id} className={'edu-video-card' + (isSelected ? ' is-selected' : '')}>
                <button
                  type="button"
                  className="edu-card-thumb-btn"
                  aria-label={`Putar video ${item.title}`}
                  onClick={() => selectAndPlay(item)}
                >
                  <img src={item.posterUrl} alt={`Pratinjau ${item.title}`} loading="lazy" />
                  <div className="edu-card-play-overlay" aria-hidden="true">
                    <span className="edu-play-circle">▶</span>
                  </div>
                  {isSelected && <span className="edu-playing-tag">Dipilih</span>}
                  <span className="edu-duration-tag">{item.durationLabel}</span>
                </button>

                <div className="edu-card-body">
                  <div className="edu-meta-row">
                    <span className="edu-badge">{item.category}</span>
                    <span className="edu-badge is-secondary">{item.fileSizeLabel}</span>
                  </div>
                  <h4>{item.title}</h4>
                  <p>{item.subtitle}</p>
                  <div className="edu-card-actions">
                    <button type="button" className="edu-btn-primary" onClick={() => selectAndPlay(item)}>
                      ▶ {isSelected ? 'Putar Ulang' : 'Putar Video'}
                    </button>
                    <a
                      className="edu-btn-secondary"
                      href={item.videoUrl}
                      download={item.downloadFilename}
                      onClick={event => {
                        event.preventDefault()
                        void handleDownload(item)
                      }}
                    >
                      ⬇ Unduh
                    </a>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
