// Mount real FertilizerForm.tsx, real PhotoPicker, DP normalization, draftStore,
// actual form bridge and batch queue. Only I/O boundaries are fixture substitutes.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {isAbsolute,join} from 'node:path'
const root=fileURLToPath(new URL('../',import.meta.url)).replaceAll('\\','/'),host='127.0.0.1',port=4795,origin='http://'+host+':'+port
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const allowed=['FertilizerForm.tsx','PhotoPicker.tsx','QcSavedPhotoPicker.tsx','QcWorkOrderSmartSearch.tsx','QcMultiPaddockSection.tsx',
 'qcMultiPaddock.mjs','qcWorkOrderSelection.mjs','activity-catalog-smartsearch.css','qc-wo-smartsearch.css','qc-multi-paddock.css',
 'qcDailyPlanSource.ts','masterOperationalResources.ts','draftStore.ts','localDb.ts','qcOperationalFormBridge.ts','qcFertilizerProducts.ts','qcFormSaveIntent.mjs','qcOperationalQueue.mjs','qcOperationalSaveTransport.mjs','qcOperationalPhotoManifest.mjs']
const redirects={
 'FertilizerForm.tsx':['./firebase','firebase/firestore','./offline','./qcOperationalAdapters','./qcFormPhotoStaging'],
 'qcOperationalFormBridge.ts':['./qcOperationalAdapters'],
 'QcSavedPhotoPicker.tsx':['./useOperationalReportPhotos'],
 'qcDailyPlanSource.ts':['./firebase','firebase/firestore'],
 'masterOperationalResources.ts':['./firebase','firebase/firestore']
}
const stub=root+'uat-fertilizer-form-lab/fixtures.mjs'
assert.doesNotMatch(read('src/FertilizerForm.tsx'),/FertilizerReportScanner|scannerOpen|applyScan|Scan Laporan/)
assert.match(read('src/FertilizerForm.tsx'),/queueAvailableFertilizerUnits\(operationalItems\)/)
assert.match(read('src/FertilizerForm.tsx'),/dailyPlansForQcSession\(dailyPlanRows,'fertilizer',date,shift,mandor\)/)
assert.doesNotMatch(read('src/FertilizerForm.tsx'),/resolveQcDailyPlan\(/)
assert.match(read('src/FertilizerForm.tsx'),/qcShiftOneCarryoverCandidates\(dailyPlanRows,'fertilizer',date,shift,mandor\)/)
assert.match(read('src/firebase.ts'),/QC_HOSTED_UAT_ISOLATION_REQUIRED/)
assert.doesNotMatch(read('src/main.tsx'),/uat-fertilizer-form-lab/)
const mode=process.argv[2]
assert.ok(process.argv.length===3&&['--self-test','--browser','--queue-browser'].includes(mode))
console.log('SUCCESS: real FertilizerForm source and production isolation guards passed (offline)')
if(mode!=='--self-test'){
 const dir=process.env.QC_UAT_PLAYWRIGHT_DIR
 assert.ok(dir&&isAbsolute(dir),'QC_UAT_PLAYWRIGHT_DIR_REQUIRED')
 const browserRequire=createRequire(join(dir,'package.json'))
 const executablePath=process.env.QC_UAT_CHROMIUM_EXECUTABLE
 const {chromium}=browserRequire(executablePath?'playwright-core':'playwright')
 const {build}=await import('vite')
 const seen=new Set()
 const plugin={name:'fertilizer-form-fixture-boundaries',enforce:'pre',resolveId(id,importer){
  if(importer?.startsWith(root+'src/')){
   const file=importer.slice((root+'src/').length)
   if(redirects[file]?.includes(id)){seen.add(file+':'+id);return stub}
   if(id==='firebase'||id.startsWith('firebase/')||['./firebase','./offline','./qcOperationalAdapters','./qcFormPhotoStaging'].includes(id))throw Error('UNEXPECTED_LIVE_IMPORT '+file+':'+id)
  }
 },generateBundle(_options,bundle){
  const ids=Object.values(bundle).filter(o=>o.type==='chunk').flatMap(o=>Object.keys(o.modules))
  const src=ids.filter(id=>id.startsWith(root+'src/')).map(id=>id.slice((root+'src/').length))
  for(const id of src)assert.ok(allowed.includes(id),'UNEXPECTED_SOURCE '+id)
  for(const id of ['FertilizerForm.tsx','PhotoPicker.tsx','qcDailyPlanSource.ts','masterOperationalResources.ts','draftStore.ts','localDb.ts','qcOperationalFormBridge.ts','qcOperationalQueue.mjs'])assert.ok(src.includes(id),'MISSING_REAL_COMPONENT '+id)
  for(const [file,imports] of Object.entries(redirects))for(const id of imports)assert.ok(seen.has(file+':'+id),'MISSING_BOUNDARY '+file+':'+id)
  assert.ok(!ids.some(id=>/node_modules\/(?:firebase|@firebase)\//.test(id)),'FIREBASE_BUNDLE_DENIED')
 }}
 const built=await build({root,configFile:false,envDir:false,publicDir:false,logLevel:'warn',plugins:[plugin],build:{write:false,emptyOutDir:false,minify:false,rollupOptions:{input:root+'uat-fertilizer-form-lab/main.jsx'}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(r=>r.output??[]).filter(o=>o.type==='chunk')
 assert.equal(chunks.length,1);assert.equal(chunks[0].imports.length,0);assert.equal(chunks[0].dynamicImports.length,0)
 const csp="default-src 'none'; script-src 'self'; connect-src 'none'; img-src blob: data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
 const server=createServer((req,res)=>{
  res.setHeader('Content-Security-Policy',csp);res.setHeader('Cache-Control','no-store')
  if(req.method!=='GET'||req.headers.host!==host+':'+port){res.writeHead(403).end();return}
  if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><meta charset="utf-8"><title>Fertilizer Form Lab</title><div id="root"></div><script type="module" src="/lab.js"></script>')}
  else if(req.url==='/lab.js'){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(chunks[0].code)}
  else res.writeHead(404).end()
 })
 let browser,context,n=0
 const violations=[]
 const check=async(name,fn)=>{try{await fn()}catch(e){throw Error('FAIL: '+name,{cause:e})}n++;console.log('PASS: '+name)}
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve)})
  browser=await chromium.launch({headless:true,executablePath})
  context=await browser.newContext({serviceWorkers:'block',...(mode==='--queue-browser'?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{})})
  await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin===origin||u.protocol==='blob:'||u.protocol==='data:')await route.continue();else{violations.push('external');await route.abort()}})
  await context.routeWebSocket('**/*',ws=>{violations.push('websocket');ws.close()})
  await context.addInitScript(()=>{globalThis.cspViolations=[];document.addEventListener('securitypolicyviolation',e=>cspViolations.push(e.effectiveDirective))})
  const page=await context.newPage();page.on('pageerror',e=>violations.push(e.message))
  const card=()=>page.locator('.active-unit-card')
  // Match direct label text rather than option text included in a native select label.
  const field=name=>{
   assert.match(name,/^[A-Za-z0-9 .()]+$/,'UNSAFE_FIXTURE_LABEL')
   return card().locator('xpath=.//label[normalize-space(text()[1])="'+name+'"]/*[self::input or self::select or self::textarea]')
  }
  const selectField=async(name,value)=>{
   const control=field(name)
   await control.waitFor({state:'visible'})
   assert.equal(await control.count(),1,'EXPECTED_ONE_FIELD '+name)
   assert.deepEqual(await control.selectOption({value}),[value],'OPTION_NOT_SELECTED '+name)
   assert.equal(await control.inputValue(),value)
  }
  const button=name=>page.getByRole('button',{name,exact:true})
  const picker=()=>card().getByRole('combobox',{name:'Daily Plan sumber Shift 1'})
  const msg=value=>page.locator('.qc-entry-feedback').getByText(value,{exact:false}).waitFor()
  const queue=()=>page.evaluate(()=>fertLab.queue())
  const session=async()=>{await page.locator('.session-bar input[type=date]').fill('2026-11-12');await page.locator('.session-bar select').first().selectOption('2');await page.locator('.session-bar input[placeholder="Ketik nama mandor"]').fill('Mandor B');await page.locator('.session-bar select').last().selectOption('Asisten A');await field('Paddock').getByText('C-003',{exact:true}).waitFor({state:'attached'})}
  const link=async id=>page.waitForFunction(id=>[...document.querySelectorAll('.active-unit-card label')].some(x=>x.firstChild?.textContent?.trim()==='Daily Plan ID'&&x.querySelector('input')?.value===id),id)
  await page.goto(origin);await page.locator('.qc-fertilizer-form').waitFor();assert.equal(await page.getByRole('button',{name:'Scan Laporan',exact:true}).count(),0)
  if(mode==='--browser'){
  await check('own session maps same paddock to Shift 2 source and DAP',async()=>{await session();await selectField('Paddock','C-003');await link('DP-F2');assert.equal(await field('Monthly Plan ID').inputValue(),'MP-DP-F2');assert.equal(await field('Dosis Target').inputValue(),'150');const opts=await field('Paddock').locator('option').allTextContents();assert.ok(!opts.includes('OLD-001')&&!opts.includes('SPRAY-001')&&!opts.includes('NO-SHIFT'))})
  await check('explicit Shift 1 carryover keeps actual executor and switches material',async()=>{await picker().selectOption('DP-F1');await link('DP-F1');assert.equal(await field('Monthly Plan ID').inputValue(),'MP-DP-F1');assert.equal(await field('Dosis Target').inputValue(),'450');await page.waitForFunction(()=>document.querySelector('.filling-row input[list]')?.value==='Synthetic NK');assert.equal(await page.locator('.session-bar select').first().inputValue(),'2');assert.equal(await page.locator('.session-bar input[placeholder="Ketik nama mandor"]').inputValue(),'Mandor B')})
  await check('ambiguous own DP requires explicit ID and draft stays local',async()=>{await selectField('Paddock','D-004');assert.equal(await field('Daily Plan ID').inputValue(),'');await button('Simpan Draft Semua Unit').click();await msg('Draft lokal tersimpan');assert.equal((await queue()).length,0);await card().getByRole('combobox',{name:'Pilih Daily Plan ID'}).selectOption('DP-A2');await link('DP-A2');assert.equal(await field('Dosis Target').inputValue(),'150')})
  await check('changing shift and mandor invalidates source without reassignment',async()=>{await page.locator('.session-bar select').first().selectOption('1');assert.equal(await field('Daily Plan ID').inputValue(),'');assert.equal(await picker().count(),0);await page.locator('.session-bar input[placeholder="Ketik nama mandor"]').fill('Mandor A');assert.equal(await field('Daily Plan ID').inputValue(),'');await session();await picker().selectOption('DP-F1');await link('DP-F1');await page.locator('.session-bar input[placeholder="Ketik nama mandor"]').fill('Mandor A');assert.equal(await field('Daily Plan ID').inputValue(),'');await session()})
  await check('carryover overnight HOLD and Over Actual survive reload and queue',async()=>{await picker().selectOption('DP-F1');await link('DP-F1');await field('Jenis Unit').fill('Stool Splitter');await selectField('No. Unit','SS001');await card().locator('.fertilizer-working-time input').nth(0).fill('15:00');await card().locator('.fertilizer-working-time input').nth(1).fill('01:00');await field('Jumlah (Kg)').fill('4050');await field('Hasil Kerja (Ha)').fill('9');await button('+ Tambah Issue').click();await card().getByPlaceholder('Jenis issue').fill('Downtime');await card().getByLabel('Jam mulai issue').fill('23:30');await card().getByLabel('Jam selesai issue').fill('00:30');await page.waitForFunction(async()=>{await fertLab.waitDraft();return (await fertLab.readDraft())?.cards[0]?.downtime[0]?.end==='00:30'});await page.reload();await page.locator('.qc-fertilizer-form').waitFor();await link('DP-F1');assert.equal(await field('Hasil Kerja (Ha)').inputValue(),'9');await button('Simpan Semua Unit').click();await msg('1 unit tersimpan dalam antrean');const row=(await queue()).find(j=>j.record.dailyPlanId==='DP-F1');assert.ok(row);const q=row.record;assert.equal(q.formType,'fertilizer');assert.equal(q.monthlyPlanLineId,'MP-DP-F1');assert.equal(q.shift,'2');assert.equal(q.name,'Mandor B');assert.equal(q.actualAreaHa,9);assert.equal(q.plannedDailyAreaHa,8);assert.equal(q.holdTotalMinutes,60);assert.equal(q.effectiveWorkingMinutes,540);assert.equal(q.productivityHaPerHour,1);assert.equal(q.pengisianList[0].dosisAktual,450);assert.equal(q.actualPlanMaterials[0].totalMaterial,4050)})
  await check('Uploaded correction cannot silently change source',async()=>{const q=(await queue()).find(j=>j.record.dailyPlanId==='DP-F1').record;await page.evaluate(q=>fertLab.editFixture([{...q,saveType:'uploaded',firestoreSaveState:'confirmed'}]),q);await page.getByRole('heading',{name:'Koreksi Fertilizer Uploaded'}).waitFor();await link('DP-F1');const count=(await queue()).length;await picker().selectOption('');await selectField('Paddock','C-003');await link('DP-F2');await button('Simpan Koreksi Uploaded').click();await msg('Daily Plan QC Uploaded tidak boleh dipindah');assert.equal((await queue()).length,count)})
  await check('manual form has no scanner and historical scan metadata survives correction without replacing photo',async()=>{
   const q=(await queue()).find(j=>j.record.dailyPlanId==='DP-F1').record
   const legacy={...q,id:'qc-v2-uat-fertilizer-history',saveType:'uploaded',firestoreSaveState:'confirmed',scanConfidence:91,scanRawText:'synthetic old scan',scanSourceFileName:'old-report.png',scanAppliedAt:'2026-11-12T01:00:00.000Z',scanReportDriveUrl:'https://drive.google.com/file/d/fixture/view'}
   await page.evaluate(r=>fertLab.editFixture([r]),legacy);await page.getByRole('heading',{name:'Koreksi Fertilizer Uploaded'}).waitFor();await link('DP-F1')
   assert.equal(await page.getByRole('button',{name:'Scan Laporan',exact:true}).count(),0)
   await button('Simpan Koreksi Uploaded').click();await msg('1 unit tersimpan dalam antrean')
   const job=(await queue()).find(j=>j.record.id===legacy.id);assert.ok(job)
   for(const field of ['scanConfidence','scanRawText','scanSourceFileName','scanAppliedAt','scanReportDriveUrl'])assert.equal(job.record[field],legacy[field])
   assert.equal(job.changes.some(c=>c.kind==='scan'),false)
  })
  }
  await check('two pending Fertilizer units stay in the form while the third is queued',async()=>{
   await page.evaluate(()=>fertLab.editFixture([]))
   await session()
   for(const [index,noUnit] of ['SS001','SS002','SS003'].entries()){
    if(index)await page.locator('.add-tab').click()
    await selectField('Paddock','C-003');await link('DP-F2')
    await field('Jenis Unit').fill('Stool Splitter');await selectField('No. Unit',noUnit)
    await card().locator('.fertilizer-working-time input').nth(0).fill('15:00')
    await card().locator('.fertilizer-working-time input').nth(1).fill('18:00')
    await field('Jumlah (Kg)').fill('150')
    if(index)await field('Hasil Kerja (Ha)').fill('1')
    await field('Catatan').fill('Isian '+noUnit)
   }
   await page.waitForFunction(async()=>{await fertLab.waitDraft();return (await fertLab.readDraft())?.cards[2]?.catatan==='Isian SS003'})
   const pending=await page.evaluate(async()=>{
    const draft=await fertLab.readDraft()
    const rows=draft.cards.slice(0,2).map(card=>({
     record:{id:'qc-v2-'+draft.sessionId+'-'+card.id,ownerUid:'uat-fertilizer',formType:'fertilizer',clientRevision:'older',noUnit:card.noUnit},
     intent:{baseRevision:null,changes:[]},
    }))
    await fertLab.seedPending(rows)
    return rows.map(row=>row.record.id)
   })
   await button('Simpan Semua Unit').click()
   await msg('1 unit baru masuk antrean')
   await msg('Isian SS001, SS002 tetap di form')
   assert.equal(await field('No. Unit').inputValue(),'SS001')
   const queued=await queue()
   for(const id of pending)assert.equal(queued.find(job=>job.record.id===id).record.clientRevision,'older')
   assert.ok(queued.some(job=>job.record.noUnit==='SS003'&&job.record.saveType==='ready'&&job.record.catatan==='Isian SS003'))
   const retained=await page.evaluate(async()=>{
    await fertLab.waitDraft()
    return (await fertLab.readDraft())?.cards.map(card=>[card.noUnit,card.waitingForQc])
   })
   assert.deepEqual(retained,[['SS001',true],['SS002',true]],await page.locator('.qc-entry-feedback').innerText())
   await page.reload()
   await page.getByText(/Menunggu konfirmasi QC/).waitFor()
   assert.equal(await field('Catatan').inputValue(),'Isian SS001')
   assert.equal(await field('Hasil Kerja (Ha)').inputValue(),'')
   await page.getByRole('tab',{name:/SS002/}).click()
   assert.equal(await field('Catatan').inputValue(),'Isian SS002')
  })
  await check('browser only uses fixture queue and local draft DB; no external connections',async()=>{const dbs=await page.evaluate(async()=> (await indexedDB.databases()).map(d=>d.name).sort());assert.deepEqual(dbs,['qc_react_local_v2','qc_uat_fertilizer_form_capture_v1']);assert.deepEqual(violations,[]);assert.deepEqual(await page.evaluate(()=>cspViolations),[])})
  console.log('SUCCESS: '+n+' actual FertilizerForm session mapping and carryover checks (no backend sync)')
 }catch(error){
  // Synthetic lab only: emit field labels and select options for diagnosing locator failures.
  try{
   const page=context?.pages()[0]
   if(page){
    const fields=await page.locator('.active-unit-card label').evaluateAll(labels=>labels.map(label=>({label:label.firstChild?.textContent?.trim(),controls:[...label.querySelectorAll(':scope > input,:scope > select,:scope > textarea')].map(c=>({tag:c.tagName,options:c.tagName==='SELECT'?[...c.options].map(o=>o.value):undefined}))})))
    console.error('FERTILIZER FIXTURE DOM:',JSON.stringify(fields))
   }
  }catch{}
  throw error
 }finally{try{if(context)await context.close();if(browser)await browser.close()}finally{if(server.listening)await new Promise(resolve=>server.close(resolve))}}
}
