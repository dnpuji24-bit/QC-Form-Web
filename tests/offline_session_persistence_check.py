from pathlib import Path

root=Path(__file__).resolve().parents[1]
session=(root/'src'/'NativePortalSession.tsx').read_text(encoding='utf-8')
firebase=(root/'src'/'firebase.ts').read_text(encoding='utf-8')

assert 'browserLocalPersistence' in firebase
assert 'persistentLocalCache' in firebase
assert 'persistentMultipleTabManager' in firebase
assert 'await firebaseAuthPersistenceReady' in session
assert 'await readApprovedFirebaseSession()' in session
assert 'createOfflineLease(next,auth.currentUser!' in session
assert 'setRetainedOffline(true)' in session
assert '<OfflinePortal key={offlineLease.user.firebaseUid}' in session
assert "window.addEventListener('online',reconnect)" in session
assert 'await signInWithEmailAndPassword(firebaseAuth,email,secret)' in session
print('Firebase session persistence and verified offline access check: OK')
