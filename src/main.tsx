import React from 'react'
import ReactDOM from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import NativePortalSession from './NativePortalSession'
import { portalTheme } from './portalTheme'
import SaveStatusPopup from './SaveStatusPopup'
import ScrollToTopButton from './ScrollToTopButton'
import './styles.css'
import './theme.css'
import './network.css'
import './field-ui.css'
import './save-status.css'
import './ui-enhancers.css'
import './antd-portal.css'
import './prd-tokens.css'
import './ui-desktop.css'
import './ui-mobile.css'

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
