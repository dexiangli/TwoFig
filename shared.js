// Shared mode keeps only the project tree and small text fields in memory.
function openWorkspace(rows){
 if(!rows)return null
 const cache=new Map(rows), staged=new Map(), pending=new Map()
 let running=null
 async function api(path,payload,binary=false){
  const r=await fetch('/'+path,{method:'POST',headers:{'X-TwoFig':'workspace'},body:binary?payload:JSON.stringify(payload)})
  if(r.status===404&&binary)return null
  if(!r.ok)throw Error(r.status===409?'STALE_REVISION':'本机共享库读写失败')
  return binary&&!payload?r.arrayBuffer():r.json()
 }
 const getItem=k=>staged.get(k)??cache.get(k)??null
 function accept(changes){
  for(const [k,,v] of changes){cache.set(k,v);seen.set(k,v)}
 }
 async function pump(){
  while(pending.size){
   const changes=[...pending].map(([k,v])=>[k,cache.get(k)??null,v])
   pending.clear()
   try{
    await api('commit',{changes})
    accept(changes)
    for(const [k,,v] of changes)if(unsaved.get(k)===v)unsaved.delete(k)
   }catch{
    pending.clear();reportStorage();$('noteState').textContent='有修改未保存';return
   }
  }
  reportStorage()
  if(!unsaved.size&&notes.value===cache.get(key+'.note'))$('noteState').textContent='已保存到本机'
 }
 function enqueue(k,v){
  unsaved.set(k,v);pending.set(k,v)
  if(!running)running=pump().finally(()=>{running=null})
  return true
 }
 async function select(updated,record){
  const k=baseKey+'.book',v=JSON.stringify(updated)
  const changes=[...staged].filter(([id])=>id!==record.key).map(([id,value])=>[id,null,value])
  changes.push([k,cache.get(k)??null,v])
  await api('commit',{changes,initial:staged.size?[record]:[]})
  accept(changes);staged.clear()
 }
 async function refresh(k){
  if(staged.size)return
  await Promise.all(['.title','.note','.points'].map(async suffix=>{
   const id=k+suffix
   const value=await api('field',{k:id})
   cache.set(id,value);seen.set(id,value)
  }))
 }
 async function transact(k,fn){
  if(staged.size)return fn(undefined).result
  for(let i=0;i<3;i++){
   const {tag,state}=await api('load',{k})
   const action=fn(state)
   if(action.write)try{await api('commit',{k,tag,state:action.write})}
   catch(e){if(e.message==='STALE_REVISION')continue;throw e}
   return action.result
  }
  throw Error('STALE_REVISION')
 }
 return {getItem,enqueue,refresh,select,transact,api,staged,async drain(){await running;return !unsaved.size}}
}

// One explicit transfer from legacy file:// storage. Source bytes stay binary.
async function legacyBundle(){
 const records=[],files=[],parts=[],hashes=new Set()
 for(const f of book.figs){
  const k=baseKey+f.id
  const state=await stateStore.load(k,read(k)||'{}',f.model)
  const fields=['.title','.note','.points'].map(s=>read(k+s))
  if(fields[2])JSON.parse(fields[2])
  records.push({state,fields})
  const h=f.model?.hash
  if(h&&!hashes.has(h)){
   const bytes=await bytesFor(h)
   if(!bytes||await digest(bytes)!==h)throw Error('来源缺失或数据校验失败')
   hashes.add(h);files.push([h,bytes.byteLength]);parts.push(bytes)
  }
 }
 for(const b of book.boards||[])for(const {photo:h} of b.items){
  if(!h||hashes.has(h))continue
  const bytes=await bytesFor(h)
  if(!bytes||await digest(bytes)!==h)throw Error('拼图照片缺失')
  hashes.add(h);files.push([h,bytes.byteLength]);parts.push(bytes)
 }
 if(badRecords.size)throw Error('请先修复异常记录')
 const header=new Blob([JSON.stringify({format:'TwoFig-1',book,records,files})])
 return new Blob([String(header.size).padStart(12,'0'),header,...parts])
}
async function importBundle(file){
 const n=Number(await file.slice(0,12).text())
 if(!Number.isSafeInteger(n)||n<1||12+n>file.size)throw Error('迁移文件无效')
 let offset=12+n
 const {format,book:old,files,records}=JSON.parse(await file.slice(12,offset).text())
 if(format!=='TwoFig-1'||!validBook(old)||records.length!==old.figs.length)throw Error('项目索引异常')
 const hashes=new Set(),changes=[],initial=[]
 const updated=structuredClone(book),start=updated.folders.length
 updated.folders.push(...old.folders)
 for(const [hash,size] of files){
  if(!Number.isSafeInteger(size)||size<1||size>256*1024*1024)throw Error('原文件大小超出限制')
  const bytes=await file.slice(offset,offset+size).arrayBuffer()
  if(bytes.byteLength!==size||await digest(bytes)!==hash)throw Error('原文件校验失败')
  await shared.api('source/'+hash,bytes,true)
  hashes.add(hash);offset+=size
 }
 if(offset!==file.size)throw Error('文件长度不符')
 const ids=new Map()
 for(const [i,f] of old.figs.entries()){
  const {state,fields}=records[i]
  if(!/^(\.[a-zA-Z0-9_-]+)?$/.test(f.id)||state.key!==baseKey+f.id||state.binding!==JSON.stringify(f.model??null)||f.model&&!hashes.has(f.model.hash))throw Error('图件来源或版本异常')
  if(f.model)await prepareFigure(f)
  JSON.parse(state.delta)
  if(fields[2])JSON.parse(fields[2])
  const id=f.id||'.'+crypto.randomUUID(),k=baseKey+id
  if(updated.figs.some(x=>x.id===id))throw Error('图件已存在，取消本次合并')
  ids.set(f.id,id)
  updated.figs.push({...f,id,folder:start+f.folder})
  if(f.id===old.current)updated.current=id
  initial.push({...state,key:k})
  for(const [j,s] of ['.title','.note','.points'].entries())if(fields[j])changes.push([k+s,null,fields[j]])
 }
 for(const b of old.boards||[]){
  for(const p of b.items){
   if(p.photo&&!hashes.has(p.photo)||p.id!=null&&!ids.has(p.id))throw Error('拼图来源缺失')
   if(p.id!=null)p.id=ids.get(p.id)
  }
  b.folder=start+(b.folder??0)
  b.uid=crypto.randomUUID()
  ;(updated.boards??=[]).push(b);updated.lastBoard=b.uid
 }
 for(const entry of old.bin||[]){
  if(entry.kind==='项目')entry.folder+=start
  if(ids.has(entry.previous))entry.previous=ids.get(entry.previous)
  ;(updated.bin??=[]).push(entry)
 }
 const k=baseKey+'.book'
 changes.push([k,shared.getItem(k),JSON.stringify(updated)])
 await shared.api('commit',{changes,initial})
}
function initTransfer(){
 const btn=$('transfer'),input=document.createElement('input')
 input.type='file';input.accept='.twofig'
 btn.textContent=shared?'本机共享 · 导入旧库':'浏览器独立库 · 导出迁移包'
 btn.title=shared?'合并旧浏览器的 .twofig 文件，已有图件不会被覆盖':'将本浏览器图件及原始数据打包，供本机共享库导入'
 async function transfer(file){
  if(busy||stateStore.writing)return
  finish()
  if(!await stateStore.drain()||unsaved.size||badRecords.size||stateStore.dirty)return notify('请先解决未保存或冲突的图件')
  busy=true;document.body.classList.add('loading')
  try{
   if(file){
    await importBundle(file)
    location.reload()
   }else{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(await legacyBundle());a.download='TwoFig-'+Date.now()+'.twofig'
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    notify('迁移包包含原数据，请在本机共享库中导入')
   }
  }catch(e){alert('迁移未完成，原库保留。'+e.message)}
  finally{busy=false;document.body.classList.remove('loading')}
 }
 btn.onclick=()=>shared?input.click():transfer()
 input.onchange=()=>{const file=input.files[0];input.value='';if(file)transfer(file)}
}
