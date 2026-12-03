from pathlib import Path

root=Path(__file__).resolve().parents[1]
portal=(root/'src'/'NativeSidebarPortal.tsx').read_text(encoding='utf-8')
portal_css=(root/'src'/'native-sidebar.css').read_text(encoding='utf-8')
plan=(root/'src'/'PlanWorkspace.tsx').read_text(encoding='utf-8')
daily_ws=(root/'src'/'DailyPlanWorkspace.tsx').read_text(encoding='utf-8')
monthly_ws=(root/'src'/'MonthlyPlanWorkspace.tsx').read_text(encoding='utf-8')
actual_ws=(root/'src'/'ActualPlanWorkspace.tsx').read_text(encoding='utf-8')
daily=(root/'src'/'DailyPlanWebEntryPanel.tsx').read_text(encoding='utf-8')
field_css=(root/'src'/'field-ui.css').read_text(encoding='utf-8')

for token in ['aria-label="Menu utama"',"qc-side-group","qc-side-item","qc-sidebar-header","qc-sidebar-content"]:
    assert token in portal, f'Missing compact Data UnM token: {token}'
for token in [".qc-side-item:focus-visible",".qc-sidebar-header","@media(max-width:799px)","grid-template-columns:minmax(0,1fr)"]:
    assert token in portal_css, f'Missing compact Data UnM CSS: {token}'

assert "plan-section-menu" in plan
for name, workspace in [("Daily", daily_ws), ("Monthly", monthly_ws), ("Actual", actual_ws)]:
    assert "plan-antd-nav" in workspace and f'aria-label="Menu {name} Plan"' in workspace

for token in [
    "daily-mobile-workspace",
    "daily-form-toolbar",
    "Pekerjaan dan shift rencana",
    "DailyUnitAvailability",
    "daily-schedule-grid",
    "daily-resource-grid",
    "{totals.ready} / {totals.breakdown} / {totals.standby}",
]:
    assert token in daily, f'Missing compact Daily mobile token: {token}'

for token in [
    ".daily-form-group",
    ".daily-schedule-grid",
    ".daily-resource-grid",
    ".daily-single-form-actions",
]:
    assert token in field_css, f'Missing compact Plan/Daily CSS: {token}'

print('Mobile Plan UI check passed: Data UnM uses the responsive sidebar, all Plan workspaces use horizontal navigation, and Daily input is split into touch-friendly grouped sections.')
