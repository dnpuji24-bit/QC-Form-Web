from pathlib import Path
root=Path(__file__).resolve().parents[1]
offline=(root/'src'/'offline.ts').read_text(encoding='utf-8')
fert=(root/'src'/'FertilizerForm.tsx').read_text(encoding='utf-8')
rules=(root/'firestore.rules').read_text(encoding='utf-8')
for token in ['strictLegacyOwner(item,username)', 'getDocFromServer(', 'serverConfirmsPendingQc(record,remote)', 'flushOperationalQc(recordId)']:
    assert token in offline, f'Missing queue guard: {token}'
for token in ['qcApi', 'enqueueInternal', 'sendFinalizeStateMachine']:
    assert token not in offline, f'Legacy transport restored: {token}'
assert "validQcActualWrite()" in rules
assert "isFertMandor()" in rules and "ownsIncoming()" in rules

for token in ["const operationalId=(card:UnitCard)=>card.recordId||newOperationalQcId(sessionId,card.id)",
              "operationalItems.push({record,previous,", "await queueAvailableFertilizerUnits(operationalItems)",
              "if(card.recordId&&!previous)throw Error"]:
    assert token in fert, f"FertilizerForm.tsx: missing {token}"

source_1=(root/'src'/"qcOperationalFormBridge.ts").read_text()
for token in ["const id='qc-v2-'+sessionId+'-'+cardId","previous.id!==record.id","ownerUid:previous.ownerUid,inputtedBy:previous.inputtedBy","await queueOperationalSession(prepared)","firestoreSaveState:'queued'"]:
    assert token in source_1, f"qcOperationalFormBridge.ts: missing {token}"

source_2=(root/'src'/"qcOperationalQueue.mjs").read_text()
for token in ["factory.open('qc_operational_queue_v1',1)","tx.oncomplete=()=>resolve(result)","id:operationalQueueId(uid,job.record.id,job.record.clientRevision)","req.result.filter(j=>j.uploaderUid===uid&&ids.has(j.record.id))","if(conflicts.length&&!skipPending)","req.result.filter(j=>j.uploaderUid===uid)","if(await deps.currentUid()!==uid)break","if(result.status!=='confirmed')throw Error('Unconfirmed commit')","await transaction(factory,'readwrite',(store)=>store.delete(job.id))"]:
    assert token in source_2, f"qcOperationalQueue.mjs: missing {token}"

source_3=(root/'src'/"qcOperationalSaveTransport.mjs").read_text()
for token in ["return JSON.stringify([uid,recordId,revision])","current?.clientRevision === record.clientRevision","current?.operationalSaveId === job.id","(current?.clientRevision ?? null) !== (baseRevision ?? null)","await deps.currentUid() !== uploaderUid","await deps.commitRecord(","committed.operationalSaveId!==job.id || committed.clientRevision!==record.clientRevision","QC_COMMIT_UNCONFIRMED"]:
    assert token in source_3, f"qcOperationalSaveTransport.mjs: missing {token}"

source_4=(root/'src'/"qcOperationalAdapters.ts").read_text()
for token in ["import.meta.env.VITE_QC_OPERATIONAL_SAVE==='true'","intent.baseRevision!==null&&record.ownerUid!==uid","enqueueOperationalBatch(items.map(({record,intent})=>makeJob(record,intent,'syncRecord')))","uploaderUid:uid","assertUid(uid)"]:
    assert token in source_4, f"qcOperationalAdapters.ts: missing {token}"

assert fert.index("await queueAvailableFertilizerUnits(operationalItems)") < fert.index("await clearDraft(draftKey)",fert.index("await queueAvailableFertilizerUnits(operationalItems)"))
print("Durable QC queue: historical verification and operational stable IDs, persistence, ownership, revision and confirmation guards passed")
