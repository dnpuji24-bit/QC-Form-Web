from pathlib import Path

root=Path(__file__).resolve().parents[1]
portal=(root/'src'/'NativeSidebarPortal.tsx').read_text(encoding='utf-8')
workspace=(root/'src'/'PlanWorkspace.tsx').read_text(encoding='utf-8')
css=(root/'src'/'native-sidebar.css').read_text(encoding='utf-8')

# First-class reporting destinations in the Operational Portal.
for token in [
    "id:'summary',label:'Summary',keys:['data_plan_summary']",
    "id:'calendar',label:'Calendar Rekap'",
    "item.keys.some(key=>canViewAccess(user,key))",
    "destinations.some(x=>x.id===id)",
    "current==='summary'",
    "current==='calendar'",
    '<PlanSummaryDashboard/>',
    '<PlanCalendarRecap',
    "<PlanOfflineBanner/>",
]:
    assert token in portal, f'Missing safe main portal reporting navigation: {token}'

# Reporting routes must not remain in Plan; no duplicate tab, data model untouched.
assert "type PlanTab='monthly'|'daily'|'actual'|'reconciliation'" in workspace
for legacy in [
    "navigateTab('summary')", "navigateTab('calendar')",
    "tab==='summary'", "tab==='calendar'",
    ">Summary</button>", ">Calendar Rekap</button>",
]:
    assert legacy not in workspace, f'Duplicate reporting tab: {legacy}'

for kept in ['Monthly Plan','Daily Plan','Actual Plan','Rekonsiliasi']:
    assert kept in workspace, f'Plan input menu missing: {kept}'

assert '.qc-sidebar-content' in css

print('Main portal Summary / Calendar navigation and access regression: OK')
