export const LOCAL_DB_NAME = 'qc_react_local_v2'
export const LOCAL_DB_VERSION = 5
export const DRAFT_STORE = 'drafts'
export const QUEUE_STORE = 'queue'
export const IMAGE_STORE = 'draft_images'
export const MASTER_CACHE_STORE = 'master_cache'

export function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Penyimpanan lokal IndexedDB tidak tersedia di browser ini.'))
      return
    }

    const request = indexedDB.open(LOCAL_DB_NAME, LOCAL_DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE, { keyPath: 'key' })
      if (!db.objectStoreNames.contains(QUEUE_STORE)) db.createObjectStore(QUEUE_STORE, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(IMAGE_STORE)) {
        const images = db.createObjectStore(IMAGE_STORE, { keyPath: 'key' })
        images.createIndex('draftKey', 'draftKey', { unique: false })
      } else {
        const tx = request.transaction
        const images = tx?.objectStore(IMAGE_STORE)
        if (images && !images.indexNames.contains('draftKey')) images.createIndex('draftKey', 'draftKey', { unique: false })
      }
      if (!db.objectStoreNames.contains(MASTER_CACHE_STORE)) db.createObjectStore(MASTER_CACHE_STORE, { keyPath: 'key' })
    }

    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => reject(request.error || new Error('Penyimpanan lokal tidak tersedia.'))
    request.onblocked = () => reject(new Error('Penyimpanan lokal sedang dipakai versi lama. Tutup tab QC lain lalu buka kembali aplikasi.'))
  })
}
