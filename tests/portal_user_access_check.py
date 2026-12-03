from pathlib import Path

root = Path(__file__).resolve().parents[1]
portal = (root / 'src/NativeSidebarPortal.tsx').read_text(encoding='utf-8')
admin = (root / 'src/NativeUsersAccess.tsx').read_text(encoding='utf-8')
access = (root / 'src/accessControl.ts').read_text(encoding='utf-8')
session = (root / 'src/NativePortalSession.tsx').read_text(encoding='utf-8')
rules = (root / 'firestore.rules').read_text(encoding='utf-8')
registration = (root / 'src/qcNativeRegistration.ts').read_text(encoding='utf-8')

for token in ('Users & Access', '<NativeUsersAccess', 'canUsers'):
    assert token in portal, f'Missing portal Users integration: {token}'
for role in ('manager', 'admin', 'asisten', 'mandor_spraying', 'mandor_fertilizer', 'pengunjung'):
    assert f"'{role}'" in registration and f"'{role}'" in rules, f'Missing registration role: {role}'
assert 'firebase_registration_requests' in registration
assert 'submitNativeRegistration' in session
assert 'match /firebase_registration_requests/{uid}' in rules
assert 'requestedRole' in admin

for token in ('PERMISSION_CATALOG', 'saveRole', 'role_access'):
    assert token in admin or token in access, f'Missing role access UI/model token: {token}'
for mode in ("'none'", "'view'", "'edit'"):
    assert mode in access
for key in ('qc_spraying', 'qc_fertilizer', 'qc_records', 'data_plan_monthly', 'data_plan_daily', 'data_plan_actual', 'data_master_paddock_import', 'data_master_activity_manage', 'data_company'):
    assert key in access, f'Missing permission key: {key}'
assert 'match /role_access/{roleId}' in rules
assert 'roleAccessPath' in rules
print('Firebase registration and centralized role access check: OK')
