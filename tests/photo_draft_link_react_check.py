from pathlib import Path

root = Path(__file__).resolve().parents[1]
transport = (root/'src'/'qcOperationalSaveTransport.mjs').read_text(encoding='utf-8')
picker = (root/'src'/'PhotoPicker.tsx').read_text(encoding='utf-8')
saved_picker = (root/'src'/'QcSavedPhotoPicker.tsx').read_text(encoding='utf-8')
types = (root/'src'/'types.ts').read_text(encoding='utf-8')

assert 'photoDriveUrl?: string' in types, 'Historical Drive photo metadata must remain readable'
assert 'previous:current?.operationalPhotoManifest ?? {}' in transport
assert transport.index('await deps.putVerifiedPhoto(') < transport.index('await deps.commitRecord(')
for token in ['useOperationalReportPhotos', 'record.operationalPhotoManifest', 'photos.photos[slot]']:
    assert token in saved_picker, f'Missing saved photo behavior: {token}'
for token in ['localPreview', 'URL.createObjectURL(file)', 'normalizedPreviewSource', 'Preview foto yang dipilih']:
    assert token in picker, f'Missing photo preview behavior: {token}'

print('Photo draft regression check: verified photo manifests and browser previews are preserved.')
