from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
form = (root / 'src' / 'FertilizerForm.tsx').read_text(encoding='utf-8')
app = (root / 'src' / 'App.tsx').read_text(encoding='utf-8')
compact_app = ''.join(app.split())

required_form_tokens = [
    'Input Fertilizer per Unit','sessionId','initialRecords','recordId','pengisianKe','jenisPupuk','statusHose','dosisAktual','pemerataanPupuk','downtimeList',
    "queueAvailableFertilizerUnits",'num(f.jumlah)/num(f.hasilKerja)','averageActualDosage','weightedActualDosage','Rata-rata Dosis Aktual','Dosis Total/Ha','Simpan Koreksi Uploaded','PhotoPicker','unit-tab-rail','activeCardId','Tambah Unit','HOLD • ISSUE / DOWNTIME','Clear Input','clearInput(','Form input Fertilizer sudah dibersihkan','!editing&&<Button htmlType="button" danger onClick={()=>removeCard(card)}>Hapus Unit</Button>'
]
for token in required_form_tokens:
    assert token in form, f'Missing Fertilizer form token: {token}'

for token in ["typeQcWorkspaceView='dashboard'|'spray'|'fertilizer'",'<FertilizerForm','sameFertilizerSession','editingFertilizerRecords','Edit Session','pendingSessionSize','Koreksi','RecordReport']:
    assert token in compact_app if token.startswith('typeQcWorkspaceView') else token in app, f'Missing Fertilizer session UI token: {token}'

assert 'Rata-rata Dosis Aktual' in app and 'Dosis Total/Ha' in app, 'Fertilizer report dosage validation summary missing'

offline = (root / 'src' / 'offline.ts').read_text(encoding='utf-8')
upload_status = (root / 'src' / 'UploadStatus.tsx').read_text(encoding='utf-8')
assert 'retryQueuedRecord' in offline
for token in ['Upload terhenti','90_000']:
    assert token in upload_status, f'Missing stale upload UI token: {token}'
assert 'retryQueuedRecord(record' in app
assert "uploadInfo.state==='failed'||uploadInfo.state==='queued'" in compact_app
print('Fertilizer quick-fix check: unit removal, clear-after-draft, and stale upload recovery OK')

resolver=(root/'src'/'qcFertilizerProducts.ts').read_text(encoding='utf-8')
for token in [
    "master_materials", "setMasterProducts(", "fertilizerChoices(", "suggestedFertilizerName(",
    "Jenis Pupuk (Merk Dagang)", "fertilizerChoiceByName(value,fertilizerOptions)",
    "dosis:choice?String(choice.dosePerHa):f.dosis",
    "Nama produk belum dapat diverifikasi",
]:
    assert token in form, f'Missing fertilizer trade-brand connection: {token}'
for token in [
    "product.active", "fertilizerIngredientKey(product.activeIngredient)",
    "suggestedFertilizerName", "FertilizerChoice", "dosePerHa:component.dosePerHa",
]:
    assert token in resolver, f'Missing fertilizer commercial ingredient mapping: {token}'
assert "matchingPlan.materials.map(m=>m.material)" not in form
subprocess.run(['node',str(root/'tests'/'fertilizer_product_brand_runtime_check.cjs')],check=True)
print('Fertilizer trade-brand mapping and multi-brand selection: OK')
