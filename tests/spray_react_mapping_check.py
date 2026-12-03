from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spray = (ROOT / 'src' / 'SprayForm.tsx').read_text(encoding='utf-8')

required_static_keys = [
    'date','startTime','endTime','shift','status','name','nameOfAssistan','paddock','variety','area',
    'unit','noUnit','dropper','dropletSize','nozzle','height','rowSpacing','speed','type','activity','deskripsi',
    'adjuvant','adjuvantDosage','estUsageAdjuvant','actUsageAdjuvant','waterRate','waterQuality','actualUsage',
    'windSpeed','temperature','humidity','deltaT','weatherCondition','noted','photoBase64','id'
]
for key in required_static_keys:
    assert key in spray, f'Missing React Spray mapping key: {key}'

for token in [
    "record[`pesticide${i+1}`]",
    "record[`dosage${i+1}`]",
    "record[`estUsagePesticide${i+1}`]",
    "record[`actUsagePesticide${i+1}`]",
]:
    assert token in spray, f'Missing dynamic pesticide mapping: {token}'

assert "for(let i=0;i<4;i++)" in spray, 'Expected four pesticide slots'
assert "n(item.dosage)*n(card.area)" in spray, 'Estimated pesticide formula missing'
assert "n(card.adjuvantDosage)*n(card.waterRate)*n(card.area)" in spray, 'Estimated adjuvant formula missing'
assert "area:''" in spray, 'Actual area field should start blank/manual'
assert "p.area" not in spray and "luas_target" not in spray, 'Plan area must not populate actual area'
assert "queueFormSession" in spray, "Operational save missing"
assert "Simpan Koreksi Uploaded" in spray, 'Uploaded correction UI missing'
assert "PhotoPicker" in spray and "capture" not in spray, 'Shared camera/gallery photo picker integration missing'
assert "photoBase64" in spray and "holdIntervals" in spray, 'Photo/HOLD payload missing'

assert "sessionId" in spray and "Input Spraying per Unit" in spray and "Tambah Unit" in spray, 'Spray unit-session workflow missing'
print('Spray React mapping check passed: unit sessions, pesticide formulas, manual area, photos, and operational save verified.')
