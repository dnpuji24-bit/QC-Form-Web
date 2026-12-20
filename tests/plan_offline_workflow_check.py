from pathlib import Path
root=Path(__file__).resolve().parents[1]
app=(root/'src/App.tsx').read_text(encoding='utf-8')
session=(root/'src/NativePortalSession.tsx').read_text(encoding='utf-8')
helper=(root/'src/planOfflineReads.ts').read_text(encoding='utf-8')
portal=(root/'src/NativeSidebarPortal.tsx').read_text(encoding='utf-8')
daily_list=(root/'src/DailyPlanListPanel.tsx').read_text(encoding='utf-8')
actual_list=(root/'src/ActualPlanListPanel.tsx').read_text(encoding='utf-8')
daily_entry=(root/'src/DailyPlanWebEntryPanel.tsx').read_text(encoding='utf-8')
actual_entry=(root/'src/ActualPlanWebEntryPanel.tsx').read_text(encoding='utf-8')
plan=(root/'src/PlanWorkspace.tsx').read_text(encoding='utf-8')
banner=(root/'src/PlanOfflineBanner.tsx').read_text(encoding='utf-8')

assert "window.addEventListener('online',onReconnect)" in app
assert "window.addEventListener('online',reconnect)" in session
assert "await readApprovedFirebaseSession()" in session
assert 'readOfflineLease(' in session
assert 'await signInWithEmailAndPassword(firebaseAuth,email,secret)' in session
assert 'qcApi.login' not in app
assert 'getDocsFromCache(query)' in helper
assert "if(typeof navigator!=='undefined'&&!navigator.onLine)" in helper
assert "if(!/unavailable|deadline-exceeded|network|offline|failed to fetch/i" in helper
assert 'getPlanDocsWithCache(' in daily_list
assert 'getPlanDocsWithCache(' in actual_list
assert "metadata.fromCache?planOfflineMessage" in daily_list
assert "metadata.fromCache?planOfflineMessage" in actual_list
for panel in (daily_entry,actual_entry):
    assert "writePlanDraft(draftKey,state)" in panel
    assert "draftKey+'_saved_edit'" in panel
    assert "if(!navigator.onLine)" in panel
    assert "belum terkirim ke Firestore" in panel or "Simpan Semua saat online" in panel
    assert "getPlanDocsWithCache(" in panel
assert '<PlanOfflineBanner/>' in plan
assert 'Data tanggal yang belum pernah dibuka memerlukan internet.' in banner
assert 'useContext(NativeOfflineContext)' in portal
assert "<App user={user}" in portal
print('Offline session, cached reads, draft protection and reconnect regressions: OK')
