// Figure contents only. Project navigation and notes keep their legacy keys.
const stateStore=(()=>{
 let connection,active=null,queued=Promise.resolve(),failed=null,pending=0,writing=false
 const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('TwoFig.commit.1'):null
 let stale=false
 function db(){
  if(!connection)connection=new Promise((resolve,reject)=>{
   const r=indexedDB.open('TwoFig.state',1)
   r.onupgradeneeded=()=>r.result.createObjectStore('figures')
   r.onsuccess=()=>resolve(r.result)
   r.onerror=()=>reject(Error('DB_UNAVAILABLE'))
  }).catch(e=>{connection=null;throw e})
  return connection
 }
 function signal(){
  const bar=$('txWarning')
  bar.hidden=!failed&&!stale
  $('txMessage').textContent=failed?'本页修改未保存，请保留页面。'+(failed.code==='STALE_REVISION'?'其他页面已修改此图，可另存本页草稿。':'请检查存储空间。'):'其他页面已更新本图。重新载入后再编辑。'
  $('txRetry').hidden=!failed||failed.code==='STALE_REVISION'
  $('txReload').hidden=!!failed
  $('txDraft').hidden=!failed
 }
 if(channel)channel.onmessage=e=>{if(e.data?.key===active?.key&&e.data.rev!==active.rev){stale=true;signal()}}
 async function transact(k,fn){
  if(shared)return shared.transact(k,fn)
  const d=await db()
  return new Promise((resolve,reject)=>{
   const tx=d.transaction('figures','readwrite',{durability:'strict'}),s=tx.objectStore('figures')
   let result,err
   tx.oncomplete=()=>resolve(result)
   tx.onabort=()=>reject(err||tx.error||Error('ABORTED'))
   const r=s.get(k)
   r.onsuccess=()=>{
    try{
     const action=fn(r.result)
     result=action.result
     if(action.write)s.put(action.write,k)
    }catch(e){err=e;tx.abort()}
   }
  })
 }
 function validState(s){
  return s&&s.schema===1&&typeof s.rev==='string'&&typeof s.delta==='string'&&Array.isArray(s.receipts)
 }
 async function load(k,legacy,model){
  const binding=JSON.stringify(model??null)
  return transact(k,old=>{
   if(old){
    if(!validState(old)||old.binding!==binding)throw Error('图件版本或来源不匹配')
    return {result:old}
   }
   const first={schema:1,key:k,rev:crypto.randomUUID(),delta:legacy,binding,receipts:[]}
   return {result:first,write:first}
  })
 }
 function attach(record){
  active=record;failed=null;stale=false;signal()
  $('allowWrite').checked=false
  $('allowRows').checked=false
  window.dispatchEvent(new Event('twofig-switch'))
 }
 function next(old,edits,rev){return {...old,rev,delta:edits}}
 function announce(){channel?.postMessage({key:active.key,rev:active.rev})}
 function saveManual(edits){
  const k=key
  pending++
  $('status').textContent='正在保存…'
  queued=queued.then(async()=>{
   if(failed){failed.edits=edits;return}
   try{
    if(k!==active?.key)throw Error('NOT_READY')
    const expected=active.rev
    const result=await transact(k,old=>{
     if(!validState(old)||old.rev!==expected)throw Error('STALE_REVISION')
     const write=next(old,edits,crypto.randomUUID())
     return {write,result:write}
    })
    active=result;announce()
    $('status').textContent='已保存 · '+new Blob([edits]).size+' B'
   }catch(e){failed={edits,code:e.message};signal();$('status').textContent='本页仍有未保存修改'}
  }).finally(()=>{pending--})
  return queued
 }
 async function drain(){await queued;if(shared)await shared.drain();return !failed&&!pending&&!writing}
 function replay(record,id,hash){
  const hit=record.receipts.find(r=>r.id===id)
  if(hit)return hit.hash===hash?{...hit.reply,replayed:true}:{ok:false,error:'REQUEST_ID_REUSED',changed:0}
 }
 async function apply(req,hash,prepare){
  const fail=error=>({ok:false,error,changed:0})
  if(writing||busy||pending||failed||!active)return fail('NOT_READY')
  if(!$('allowWrite').checked)return fail('WRITE_DISABLED')
  const k=key,expected=active.rev,view=soloIndex
  writing=true
  const root=document.querySelector('main')
  root.inert=true
  try{
   const result=await transact(k,old=>{
    if(!validState(old))return {result:fail('STATE_UNAVAILABLE')}
    const prior=replay(old,req.requestId,hash)
    if(prior)return {result:prior}
    if(k!==key||old.rev!==expected||req.ifRev!==expected||stale)return {result:fail('STALE_REVISION')}
    if(!$('allowWrite').checked||view!==soloIndex||pending)return {result:fail('EDIT_IN_PROGRESS')}
    const candidate=prepare()
    if(!candidate.ok)return {result:candidate}
    const changed=candidate.edits!==candidate.before
    const write=next(old,candidate.edits,changed?crypto.randomUUID():old.rev)
    const reply={ok:true,requestId:req.requestId,figure:req.figure,rev:write.rev,changed:changed?candidate.count:0,warnings:candidate.warnings,saved:true}
    write.receipts=[...old.receipts.slice(-31),{id:req.requestId,hash,reply}]
    return {write,result:{reply,write,candidate}}
   })
   if(!result.write)return result
   active=result.write
   if(result.reply.changed){
    const c=result.candidate
    remember(stack,c.before);future=[];data=c.items;sel=-1;workRevision++;editRevision++
    announce();paint();notify('AI 已保存 '+c.count+' 项操作 · 可一次撤销')
   }
   return result.reply
  }catch(e){return fail(e.message==='STALE_REVISION'?e.message:'STORAGE_FAILURE')}
  finally{writing=false;root.inert=false}
 }
 $('txRetry').onclick=()=>{if(failed){const v=failed.edits;failed=null;signal();saveManual(v)}}
 $('txReload').onclick=()=>{if(!failed&&!pending&&!unsaved.size)location.reload()}
 $('txDraft').onclick=()=>{
  const link=document.createElement('a')
  link.download='TwoFig-draft.json'
  link.href=URL.createObjectURL(new Blob([JSON.stringify({figure:book.current,model:source?.model,delta:JSON.parse(delta(data)),title:figTitle,notes:notes.value,points:pointNotes})],{type:'application/json'}))
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1500)
 }
 window.addEventListener('beforeunload',e=>{if(failed||pending||writing){e.preventDefault();e.returnValue=''}})
 return {load,attach,apply,saveManual,drain,get rev(){return active?.rev},get writing(){return writing},get dirty(){return !!failed||pending>0||stale},get ready(){return !!active&&!busy&&!missingSource}}
})()
