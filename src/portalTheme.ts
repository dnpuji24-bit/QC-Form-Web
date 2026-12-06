import type { ThemeConfig } from 'antd'

/**
 * Ant Design theme mapped directly to PRD Fase 1 & Fase 5 tokens:
 * - Primary: --hijau-utama (#16794A)
 * - Warning: --kuning-matahari (#F2B01E)
 * - Error: --merah (#C0392B)
 * - Layout background: --latar (#F5F7F4)
 * - Touch target height: 48px
 */
export const portalTheme: ThemeConfig = {
  token: {
    colorPrimary: '#16794A',
    colorPrimaryHover: '#0E5636',
    colorPrimaryActive: '#0E5636',
    colorSuccess: '#16794A',
    colorWarning: '#F2B01E',
    colorError: '#C0392B',
    colorText: '#1B2A22',
    colorTextSecondary: '#5C6B62',
    colorBgLayout: '#F5F7F4',
    colorBgContainer: '#FFFFFF',
    colorBorder: '#E2E8E4',
    borderRadius: 14,
    borderRadiusLG: 16,
    controlHeight: 48,
    fontSize: 15,
    fontFamily: 'Inter, "Segoe UI", Roboto, system-ui, -apple-system, sans-serif',
  },
  components: {
    Card: { bodyPadding: 20, borderRadiusLG: 16 },
    Button: { borderRadius: 14, controlHeight: 48 },
    Layout: { headerBg: '#FFFFFF', bodyBg: '#F5F7F4' },
    Table: { headerBg: '#E7F3EC', headerColor: '#1B2A22' },
    Notification: { zIndexPopup: 10020 },
  },
}
