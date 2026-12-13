import type { ThemeConfig } from 'antd'

/**
 * Ant Design theme mapped directly to the unified QC Form Lapangan design tokens:
 * - Primary: --color-primary (#046645), active/hover (#0f4d38)
 * - Warning: --color-warning (#a36a14)
 * - Error: --color-danger (#b8252f)
 * - Surface canvas: --color-surface (#faf9f7), container (#ffffff)
 * - Text: --color-text (#001f1f), muted (#455252)
 * - Touch target height: 48px
 */
export const portalTheme: ThemeConfig = {
  token: {
    colorPrimary: '#046645',
    colorPrimaryHover: '#0f4d38',
    colorPrimaryActive: '#0f4d38',
    colorSuccess: '#046645',
    colorWarning: '#a36a14',
    colorError: '#b8252f',
    colorText: '#001f1f',
    colorTextSecondary: '#455252',
    colorTextTertiary: '#6a7878',
    colorBgLayout: '#faf9f7',
    colorBgContainer: '#ffffff',
    colorBorder: '#c4cccc',
    colorBorderSecondary: '#ebe7e1',
    borderRadius: 12,
    borderRadiusLG: 20,
    controlHeight: 48,
    fontSize: 15,
    fontFamily: '"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  components: {
    Card: { bodyPadding: 20, borderRadiusLG: 20 },
    Button: { borderRadius: 12, controlHeight: 48, fontWeight: 600 },
    Layout: { headerBg: '#ffffff', bodyBg: '#faf9f7' },
    Table: { headerBg: '#f7f6f2', headerColor: '#001f1f', borderColor: '#ebe7e1' },
    Notification: { zIndexPopup: 10020 },
  },
}