from pathlib import Path

root = Path(__file__).resolve().parents[1]
app = (root / 'src/App.tsx').read_text(encoding='utf-8')
portal = (root / 'src/NativeSidebarPortal.tsx').read_text(encoding='utf-8')
api = (root / 'src/api.ts').read_text(encoding='utf-8')
admin = (root / 'src/AdminPages.tsx').read_text(encoding='utf-8')
dash = (root / 'src/OperationalDashboard.tsx').read_text(encoding='utf-8')

for token in ["'logs'", 'ActivityLogs', 'OperationalDashboard', 'canViewAccess']:
    assert token in app, f'Missing QC App integration: {token}'
assert 'NativeUsersAccess' not in app

for token in ["'users'", 'NativeUsersAccess', 'Users & Access', 'canUsers']:
    assert token in portal, f'Missing Operational Portal Users integration: {token}'

for token in ['logs:', 'qc_operational_audit', 'qc_admin_audit', 'qc_logs', 'readApprovedFirebaseSession']:
    assert token in api, f'Missing Firebase audit integration: {token}'
for token in ['Activity Logs', 'AUDIT TRAIL']:
    assert token in admin, f'Missing audit UI: {token}'
for token in ['Dashboard QC', 'Luas yang Sudah Dikerjakan', 'Spray area', 'Fertilizer area', 'Pupuk tercatat', 'Total area dikerjakan', 'worked-paddocks', 'onOpenRecords']:
    assert token in dash, f'Missing dashboard metric or navigation: {token}'
assert 'Total luas pada Plan' not in dash
print('Portal Users, Firebase audit logs and operational dashboard React check: OK')
