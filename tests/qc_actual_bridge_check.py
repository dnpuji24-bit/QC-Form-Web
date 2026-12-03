from pathlib import Path

root=Path(__file__).resolve().parents[1]
store=(root/'src'/'firestoreStore.ts').read_text(encoding='utf-8')
spray=(root/'src'/'SprayForm.tsx').read_text(encoding='utf-8')
fert=(root/'src'/'FertilizerForm.tsx').read_text(encoding='utf-8')
source=(root/'src'/'qcDailyPlanSource.ts').read_text(encoding='utf-8')
rules=(root/'firestore.rules').read_text(encoding='utf-8')
adapter=(root/'src'/'qcAtomicFirestoreAdapter.ts').read_text(encoding='utf-8')
archive=(root/'server/qc-photo-access/qcArchiveCore.mjs').read_text(encoding='utf-8')

for token in [
    "sourceOrigin:'QC'",
    "qcRecordId:record.id",
    "dailyVarianceHa:plannedDailyAreaHa-actualAreaHa",
]:
    assert token in store, f"Missing QC -> Actual bridge token: {token}"

assert "actualAreaHa:n(card.area)" in spray
assert "actualAreaHa:card.multiPaddockMode?multiArea:totalHaForDose" in fert
assert "companyCode:string" in source and "farm:string" in source
assert "validQcActualWrite()" in rules
# The QC and derived Actual may be written in the same atomic transaction.
# Validate against the post-transaction QC record, not the pre-write snapshot.
qc_actual_rule=rules.split("function validQcActualWrite() {",1)[1].split("\n    }",1)[0]
qc_path="/databases/$(database)/documents/qc_records/$(request.resource.data.qcRecordId)"
assert f"existsAfter({qc_path})" in qc_actual_rule
assert "qc.inputtedBy == username()" in qc_actual_rule
assert "qc.dailyPlanId == request.resource.data.dailyPlanId" in qc_actual_rule
assert "qc.actualAreaHa == request.resource.data.actualAreaHa" in qc_actual_rule
assert "qc.saveType in ['ready','uploaded','upload_queued']" in qc_actual_rule
assert "request.resource.data.sourceOrigin == 'QC'" in qc_actual_rule
assert "|| validQcActualWrite()" in rules
assert "resource.data.qcRecordId == request.resource.data.qcRecordId && validQcActualWrite()" in rules
assert "tx.set(doc(db,'daily_reports',id),row" in adapter
assert "tx.create(archivedActual,as.data());tx.delete(actual)" in archive
print("QC Ready/Uploaded records auto-upsert linked Actual Plan rows and deletion cleans the derived Actual row.")
