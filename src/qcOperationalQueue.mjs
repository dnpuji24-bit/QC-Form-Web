import { operationalQueueId, processOperationalQcJob } from './qcOperationalSaveTransport.mjs'

export function operationalFailureForRecord(failures,recordId){
  if(!Array.isArray(failures)||typeof recordId!=='string')return ''
  for(const failure of failures){
    try{
      const key=JSON.parse(failure.id)
      if(Array.isArray(key)&&key.length===3&&key[1]===recordId&&typeof failure.error==='string')
        return failure.error.replace(/[\r\n\t]+/g,' ').slice(0,280)
    }catch{}
  }
  return ''
}

// Dedicated DB: never clear, migrate, or replay the legacy Spreadsheet queue.
export function openOperationalQueue(factory=globalThis.indexedDB) {
  return new Promise((resolve,reject)=>{
    if (!factory) return reject(Error('IndexedDB unavailable'));
    const req=factory.open('qc_operational_queue_v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('jobs',{keyPath:'id'});
    req.onerror=()=>reject(req.error);
    req.onblocked=()=>reject(Error('Operational queue database blocked'));
    req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>db.close();resolve(db)};
  });
}
async function transaction(factory,mode,run) {
  const db=await openOperationalQueue(factory);
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('jobs',mode);let result,abortReason;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(abortReason||tx.error||Error('Penyimpanan antrean QC di perangkat dibatalkan. Periksa antrean sebelum mencoba lagi.'));
      tx.onerror=()=>reject(tx.error||Error('Queue transaction failed'));
      const abort=error=>{abortReason=error;tx.abort()};
      try {run(tx.objectStore('jobs'),value=>{result=value},abort)}
      catch(error){abort(error)}
    });
  } finally {db.close()}
}
export async function enqueueOperationalJob(job,factory) {
  const id=operationalQueueId(job.uploaderUid,job.record.id,job.record.clientRevision);
  if (!Array.isArray(job.changes)||!['syncRecord','finalizeRecord'].includes(job.action))throw Error('Invalid job');
  const next={...structuredClone(job),id,createdAt:Date.now()};
  return transaction(factory,'readwrite',(store,done)=>{
    const req=store.get(id);
    req.onsuccess=()=>{
      if(req.result){done(req.result);return}
      store.add(next);done(next);
    };
  });
}
export async function listOperationalJobs(uid,factory) {
  if (!uid) throw Error('Authenticated UID required');
  return transaction(factory,'readonly',(store,done)=>{
    const req=store.getAll();
    req.onsuccess=()=>done(req.result.filter(j=>j.uploaderUid===uid).sort((a,b)=>a.createdAt-b.createdAt));
  });
}
// Persistent backoff prevents every open tab repeatedly hitting the same failing job.
export function operationalRetryDelay(attempt,error){
  const quota=/resource-exhausted|quota|too many requests|\b429\b/i.test(String(error?.code||'')+' '+String(error?.message||error||''))
  const base=quota?300000:30000
  return Math.min(1800000,base*2**Math.min(10,Math.max(0,Number(attempt||1)-1)))
}
export function operationalRetryDue(job,now=Date.now(),forceRecordId=''){
  return (forceRecordId&&job.record?.id===forceRecordId)||!job.nextAttemptAt||job.nextAttemptAt<=now
}
const running=new Map();
export function flushOperationalJobs(uid,deps,factory) {
  if (!uid) return Promise.reject(Error('Authenticated UID required'));
  const workerKey=uid+':'+(deps.scope||'default');
  if(running.has(workerKey))return running.get(workerKey);
  const run=async()=>{
    let sent=0;const blocked=new Set();const failures=[];
    for(const job of (await listOperationalJobs(uid,factory)).filter(j=>deps.acceptJob?deps.acceptJob(j):true)){
      if(await deps.currentUid()!==uid)break;
      if(blocked.has(job.record.id))continue;
      if(deps.forceRecordId&&job.record.id!==deps.forceRecordId)continue;
      if(!operationalRetryDue(job,Date.now(),deps.forceRecordId)){blocked.add(job.record.id);continue;}
      try{
        const result=await processOperationalQcJob(job,deps);
        if(result.status!=='confirmed')throw Error('Unconfirmed commit');
        await transaction(factory,'readwrite',(store)=>store.delete(job.id));
        sent++;
      }catch(error){
        blocked.add(job.record.id)
        const message=String(error?.message||error).replace(/[\r\n\t]+/g,' ').slice(0,280)
        failures.push({id:job.id,error:message})
        try{
          await transaction(factory,'readwrite',(store,done)=>{
            const req=store.get(job.id)
            req.onsuccess=()=>{
              const item=req.result
              if(item?.record?.clientRevision===job.record.clientRevision)
                {
                  const attempts=Number(item.attempts||0)+1,now=Date.now()
                  store.put({...item,lastError:message,lastAttemptAt:now,attempts,nextAttemptAt:now+operationalRetryDelay(attempts,error)})
                }
              done(null)
            }
          })
        }catch{} // A diagnostic write must never remove or advance the job.
      }
    }
    return {sent,left:(await listOperationalJobs(uid,factory)).filter(j=>deps.acceptJob?deps.acceptJob(j):true).length,failures};
  };
  // Web Locks serialize workers across tabs when available. Backend CAS remains mandatory.
  const promise=(globalThis.navigator?.locks?globalThis.navigator.locks.request('qc-operational-'+uid,run):run()).finally(()=>running.delete(workerKey));
  running.set(workerKey,promise);return promise;
}

// Check for existing jobs and insert eligible jobs in the same transaction.
async function enqueueBatch(jobs,factory,skipPending) {
  if(!Array.isArray(jobs)||!jobs.length)throw Error('Empty QC batch');
  const uid=jobs[0].uploaderUid, ids=new Set();
  const rows=jobs.map(job=>{
    if(job.uploaderUid!==uid||ids.has(job.record.id)||!Array.isArray(job.changes)||!['syncRecord','finalizeRecord'].includes(job.action))throw Error('Invalid QC batch');
    ids.add(job.record.id);
    return {...structuredClone(job),id:operationalQueueId(uid,job.record.id,job.record.clientRevision),createdAt:Date.now()};
  });
  return transaction(factory,'readwrite',(store,done,abort)=>{
    const req=store.getAll();
    req.onsuccess=()=>{
      const conflicts=req.result.filter(j=>j.uploaderUid===uid&&ids.has(j.record.id));
      if(conflicts.length&&!skipPending){
        const units=[...new Set(conflicts.map(j=>String(j.record.noUnit||'').trim()).filter(Boolean))];
        const label=units.length?'Unit '+units.join(', '):'Sebagian unit di sesi ini';
        const error=Error(label+' masih dalam antrean QC. Simpan sesi ini belum diproses. Cek Data QC pada HP ini dan tunggu konfirmasi sebelum menyimpan ulang.');
        error.code='QC_QUEUE_UNIT_PENDING';
        abort(error);return;
      }
      const pendingRecordIds=[...new Set(conflicts.map(j=>j.record.id))];
      const pending=new Set(pendingRecordIds);
      const queued=rows.filter(row=>!pending.has(row.record.id));
      for(const row of queued)store.add(row);
      done({queued,pendingRecordIds});
    };
  });
}

export async function enqueueOperationalBatch(jobs,factory){
  return (await enqueueBatch(jobs,factory,false)).queued;
}

export function enqueueAvailableOperationalBatch(jobs,factory){
  return enqueueBatch(jobs,factory,true);
}
