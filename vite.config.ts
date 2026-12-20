import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

/** Pre-cache the current build, not old assets retained by emptyOutDir:false. */
function offlineShell():Plugin {
  return {
    name:'qc-offline-shell',
    apply:'build',
    enforce:'post',
    generateBundle(_options,bundle){
      const assets=Object.keys(bundle).filter(name=>name.startsWith('assets/')&&!name.endsWith('.map')).sort()
      const version=createHash('sha256').update(assets.join('|')).digest('hex').slice(0,16)
      const template=readFileSync(new URL('./scripts/qc-react-offline-sw.js',import.meta.url),'utf8')
      const shell=['/react/','/react/manifest.webmanifest',...assets.map(name=>'/react/'+name)]
      this.emitFile({type:'asset',fileName:'sw.js',source:
        template.replace('/* BUILD_CONFIG */',()=> 'const CACHE = '+JSON.stringify('qc-react-build-'+version)+';\nconst APP_SHELL = '+JSON.stringify(shell)+';')})
    }
  }
}

/** Redirect root `/` to `/react/` and serve `/react/manifest.webmanifest` during Vite dev. */
function rootRedirectToReact(): Plugin {
  return {
    name: 'root-redirect-to-react',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || '/'
        const pathname = rawUrl.split('?')[0]
        if (pathname === '/' || pathname === '/index.html') {
          const queryIdx = rawUrl.indexOf('?')
          const suffix = queryIdx >= 0 ? rawUrl.slice(queryIdx) : ''
          res.statusCode = 302
          res.setHeader('Location', `/react/${suffix}`)
          res.end()
          return
        }
        if (pathname === '/react/manifest.webmanifest') {
          const manifestPath = resolve(process.cwd(), 'public/react/manifest.webmanifest')
          if (existsSync(manifestPath)) {
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8')
            res.end(readFileSync(manifestPath))
            return
          }
        }
        next()
      })
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  // Hosted UAT is frozen until same-project Firestore isolation is reviewed.
  if (env.VITE_QC_HOSTED_UAT === 'true') {
    throw new Error('QC_HOSTED_UAT_ISOLATION_REQUIRED')
  }
  if (command === 'build') {
    if (env.VITE_QC_LOCAL_UAT === 'true') {
      throw new Error('VITE_QC_LOCAL_UAT is only supported by the local development server.')
    }
    if (env.VITE_QC_HOSTED_UAT === 'true' && (
      env.VITE_QC_NATIVE_PORTAL !== 'true' ||
      env.VITE_QC_PHOTO_SIGN_PREVIEW !== 'true' ||
      !env.VITE_FIREBASE_API_KEY?.trim() ||
      !/^1:\d+:web:[a-f\d]+$/i.test(env.VITE_FIREBASE_APP_ID ?? '')
    )) {
      throw new Error('Hosted QC UAT requires the staging Firebase web config and native portal/photo signing.')
    }
    if (env.VITE_QC_NATIVE_PORTAL === 'true') {
      const required = [
        'VITE_FIRESTORE_ENABLED',
        'VITE_QC_FIRESTORE_ONLY',
        'VITE_QC_MASTER_FIRESTORE',
        'VITE_QC_OPERATIONAL_SAVE',
        'VITE_QC_NATIVE_REGISTRATION',
      ]
      const missing = required.filter((name) => env[name] !== 'true')
      if (missing.length) {
        throw new Error(`Native QC portal requires these variables set to true: ${missing.join(', ')}`)
      }
    }
  }

  return {
    plugins: [react(), offlineShell(), rootRedirectToReact()],
    publicDir: false,
    base: '/react/',
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
    },
    build: {
      outDir: 'public/react',
      emptyOutDir: false,
    },
  }
})
