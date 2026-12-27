import React from 'react'
import ReactDOM from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import NativePortalSession from './NativePortalSession'
import { portalTheme } from './portalTheme'
import SaveStatusPopup from './SaveStatusPopup'
import ScrollToTopButton from './ScrollToTopButton'
import { syncDocumentDeviceAttributes } from './uiViewport'
import './styles.css'
import './theme.css'
import './network.css'
import './field-ui.css'
import './save-status.css'
import './ui-enhancers.css'
import './bkm.css'
import './daily-wo-layout.css'
import './plan-input-scene.css'
import './activity-catalog-smartsearch.css'
import './qc-wo-smartsearch.css'
import './qc-multi-paddock.css'
import './cultivator-form.css'
import './components/soft-delete-restore.css'
import './portal-home.css'
import './native-sidebar.css'
import './native-users-access.css'
import './activity-logs.css'
import './antd-portal.css'
import './prd-tokens.css'
import './qc-form-modern.css'
import './monthly-plan-modern.css'
import './daily-actual-plan-modern.css'
import './material-withdrawal-modern.css'
import './bkm-modern.css'
import './master-activity-modern.css'
import './ui-desktop.css'
import './ui-mobile.css'

syncDocumentDeviceAttributes()

const NativeSidebarPortal = React.lazy(() => import('./NativeSidebarPortal'))
const NetworkStatus = React.lazy(() => import('./NetworkStatus'))
const UiEnhancers = React.lazy(() => import('./UiEnhancers'))

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/react/sw.js', { scope: '/react/' }).then((registration) => registration.update()).catch(() => {})
  })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider theme={portalTheme}>
      <AntApp component={false}>
        <NativePortalSession>{user => (
          <React.Suspense fallback={<p role="status">Memuat portal…</p>}>
            <NativeSidebarPortal user={user} />
            <NetworkStatus />
            <SaveStatusPopup />
            <UiEnhancers />
            <ScrollToTopButton />
          </React.Suspense>
        )}</NativePortalSession>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
)
