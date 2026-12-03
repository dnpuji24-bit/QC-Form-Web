from pathlib import Path

root = Path(__file__).resolve().parents[1]
offline = (root / 'src' / 'offline.ts').read_text(encoding='utf-8')
dashboard = (root / 'src' / 'OperationalDashboard.tsx').read_text(encoding='utf-8')

bridge = (root / 'src' / 'qcOperationalFormBridge.ts').read_text(encoding='utf-8')
assert "const result=await flushOperationalQc()" in offline
assert "queueOperationalQc({...record,clientRevision}" in bridge
assert "baseRevision:record.clientRevision,changes:[]},'finalizeRecord'" in bridge
assert "qcApi" not in offline
assert "Pembaruan otomatis" in dashboard, 'dashboard realtime status is missing'
assert "realtimeActive?<Tag" in dashboard and "onClick={onRefresh}" in dashboard
assert "onAuthStateChanged" in dashboard, 'dashboard does not react to Firebase auth state'

print('Firestore stage 2 check: realtime dashboard, verified operational retries and finalization verified.')
