import { useEffect, useState } from 'react'
import { collection, query } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { loadCollectionOfflineAware } from './firestoreOfflineRead'
import { loadOperationalResources } from './masterOperationalResources'
import { NOZZLE_SPEC_COLLECTION, nozzleSpecFromData, type NozzleSpec } from './nozzlePerformance'
import {
  describeOfflineFreshness,
  readOfflineCache,
  writeOfflineCache,
  type OfflineFreshnessInfo,
} from './offlineCacheAndQueue.mjs'
import OfflineFreshnessNotice from './components/OfflineFreshnessNotice'
import NozzleCalculatorPanel from './NozzleCalculatorPanel'

type ResourceNozzle = { id: string; name: string; active: boolean }
const NOZZLE_RESOURCES_CACHE_KEY = 'nozzle_resources'
const NOZZLE_SPECS_CACHE_KEY = 'nozzle_specs'

export default function NozzleCalculatorWorkspace() {
  const [resources, setResources] = useState<ResourceNozzle[]>([])
  const [specs, setSpecs] = useState<NozzleSpec[]>([])
  const [freshness, setFreshness] = useState<OfflineFreshnessInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    setBusy(true)
    setError('')
    try {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine
      let resourceList: ResourceNozzle[] = []
      if (online) {
        try {
          resourceList = await loadOperationalResources('nozzle')
          writeOfflineCache(NOZZLE_RESOURCES_CACHE_KEY, resourceList)
        } catch {
          resourceList = readOfflineCache<ResourceNozzle[]>(NOZZLE_RESOURCES_CACHE_KEY)?.data || []
        }
      } else {
        resourceList = readOfflineCache<ResourceNozzle[]>(NOZZLE_RESOURCES_CACHE_KEY)?.data || []
      }

      if (!firestoreDb) {
        const cachedSpecs = readOfflineCache<NozzleSpec[]>(NOZZLE_SPECS_CACHE_KEY)
        const list = Array.isArray(cachedSpecs?.data) ? cachedSpecs.data : []
        setResources(resourceList)
        setSpecs(list)
        setFreshness(
          describeOfflineFreshness({ online: false, hasData: list.length > 0, savedAtWit: cachedSpecs?.savedAtWit }),
        )
        return
      }

      const specRes = await loadCollectionOfflineAware<NozzleSpec>(
        query(collection(firestoreDb, NOZZLE_SPEC_COLLECTION)),
        NOZZLE_SPECS_CACHE_KEY,
        (_id, data) => nozzleSpecFromData(data),
      )
      setResources(resourceList)
      setSpecs(specRes.items.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })))
      setFreshness(specRes.freshness)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Spesifikasi nozzle tidak dapat dimuat.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  return (
    <section className="nozzle-workspace">
      <div className="section-head">
        <div>
          <div className="eyebrow">PERHITUNGAN OPERASIONAL</div>
          <h2>Kalkulator Nozzle</h2>
          <p className="muted">
            Menggunakan tabel pressure–flow–droplet dari Master Resource → Nozzle. Tetap dapat menghitung dan menyimpan riwayat saat offline memakai data terakhir perangkat.
          </p>
        </div>
        <div className="row-actions">
          <button type="button" className="ux-bounce-glass" disabled={busy} onClick={() => void load()}>
            {busy ? 'Memuat…' : '↻ Refresh Data Nozzle'}
          </button>
        </div>
      </div>
      <OfflineFreshnessNotice info={freshness} />
      {error && <div className="alert danger">{error}</div>}
      {!busy && !specs.length && freshness?.state === 'online' && (
        <div className="alert">
          Belum ada spesifikasi yang diunggah. Buka Master Activity → Master Resource → Nozzle dan unggah Excel ketentuan nozzle terlebih dahulu.
        </div>
      )}
      <NozzleCalculatorPanel resources={resources} specs={specs} />
    </section>
  )
}