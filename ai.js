// Page-scoped transports deliver typed requests. Project commands use their own scoped transaction.
;(()=>{
const version='1.3',limitBytes=8192,rowsBudget=2000
$('allowRows').checked=false
let rowsShared=0,stamp='',revision=0
const cursors=new Map(),encoder=new TextEncoder()
const bytes=v=>encoder.encode(JSON.stringify(v)).length
const short=v=>String(v??'').slice(0,64)
const figure=()=>book.current||'demo'
const sid=j=>series[j]?.id||('demo-'+j)
const column=j=>source?.columns[j+1]?.id||('c'+(j+1))
const fail=code=>({ok:false,error:code})
const policy=()=>({write:$('allowWrite').checked,summaryOnly:!$('allowRows').checked,rowsShared,rowsBudget})
function rev(){
 const current=[key,sourceRevision,workRevision,editRevision,soloIndex].join('|')
 if(stamp!==current){stamp=current;revision++;cursors.clear()}
 return stateStore.rev
}
function focused(){
 let j=null
 if(selection.length){
  j=Number(selection[0].split(',')[1])
  if(selection.some(id=>!id.endsWith(','+j)))return {series:null,via:'multiple',points:selection.length}
  return {series:sid(j),via:'selection',points:selection.length}
 }
 if(sel>=legendStart&&sel<legendStart+series.length)return {series:sid(sel-legendStart),via:'legend'}
 return soloIndex===null?{series:null,via:'none'}:{series:sid(soloIndex),via:'solo'}
}
function quality(j,scope){
 const x=series[j].x,rawScope=scope==='raw',readValue=rawScope?original:value
 const missing={x:0,y:0,both:0}
 let pairs=0,excluded=0,min=Infinity,max=-Infinity
 for(let i=0;i<values.length;i++){
  const u=readValue(i,x),v=readValue(i,j)
  if(u==null||v==null){missing[u==null?(v==null?'both':'x'):'y']++;continue}
  pairs++
  if(!rawScope&&reasonAt(i,j)){excluded++;continue}
  min=Math.min(min,v);max=Math.max(max,v)
 }
 return {total:values.length,pairs,missing,excluded,plotted:pairs-excluded,yMin:min===Infinity?null:min,yMax:max===-Infinity?null:max}
}
function info(){
 return {ok:true,version,api:1,figure:figure(),rev:rev(),persistentRev:true,focus:focused(),policy:policy(),saved:!unsaved.size&&!badRecords.size&&!stateStore.dirty}
}
function page(req,signature,total,entry,limit,base){
 let pos=0
 if(req.cursor!=null){
  const c=cursors.get(req.cursor)
  if(!c||c.rev!==base.rev||c.signature!==signature)return fail('INVALID_CURSOR')
  pos=c.pos
 }
 const items=[]
 for(;pos<total&&items.length<limit;pos++){
  const item=entry(pos)
  if(bytes({base,items,item})>limitBytes-280)break
  items.push(item)
 }
 if(!items.length&&pos<total)return fail('ITEM_TOO_LARGE')
 const nextCursor=pos<total?crypto.randomUUID():null
 if(nextCursor){
  if(cursors.size>=64)cursors.delete(cursors.keys().next().value)
  cursors.set(nextCursor,{signature,pos,rev:base.rev})
 }
 return {...base,items,total,returned:items.length,truncated:!!nextCursor,nextCursor}
}
function describe(req){
 const base=info(),what=req.list??'series'
 if(!['series','columns'].includes(what))return fail('BAD_LIST')
 const isCols=what==='columns',total=isCols?slots+1:series.length
 Object.assign(base,{title:short(figTitle),rows:values.length,curves:series.length,totalColumns:slots+1,sharedY:true,axis:{x:axis(0).slice(),y:axis(1).slice(),reverseX:!!data.work?.reverseX},list:what,methods:['describe','query','batch.preview','batch.apply']})
 return page(req,what,total,i=>{
  if(!isCols)return {id:sid(i),order:i,label:short(curve(i).t),x:column(series[i].x),y:column(i),hidden:isHidden(i),color:curve(i).lineColor||colors[i],widthPx:curve(i).width||4.7}
  const c=source?.columns[i]
  return {id:column(i-1),name:short(c?.name??['Time (s)','A (a.u.)','B (a.u.)'][i]),unit:short(c?.unit??(i?'a.u.':'s')),raw:{n:c?.n??values.length,missing:c?.missing??0}}
 },12,base)
}
function summary(){
 if(missingSource||busy)return {ready:false,version}
 const d=describe({list:'columns'})
 const n=Math.min(12,series.length)
 return {version,figure:d.figure,rev:d.rev,schema:source?2:1,title:d.title,source:source?.model.hash??'demo',rows:values.length,curves:series.length,totalColumns:d.total,columns:d.items,returned:d.returned,truncated:d.truncated,nextCursor:d.nextCursor,focus:d.focus,qualityScope:'working',quality:Array.from({length:n},(_,j)=>({id:sid(j),...quality(j,'working')})),qualityTruncated:n<series.length,edited:Object.keys(data.work?.cells||{}).length,excluded:exclusionCount(),saved:d.saved}
}
function query(req){
 const j=series.findIndex((_,i)=>sid(i)===req.series),scope=req.scope??'working'
 if(j<0)return fail('UNKNOWN_SERIES')
 if(!['raw','working'].includes(scope))return fail('BAD_SCOPE')
 const base={...info(),series:req.series,scope}
 if(req.select==null||req.select==='stats')return {...base,quality:quality(j,scope)}
 if(req.select!=='rows')return fail('BAD_SELECTOR')
 if(policy().summaryOnly)return fail('ROWS_DISABLED')
 if(rowsShared>=rowsBudget)return fail('ROW_BUDGET_EXCEEDED')
 if(!Number.isInteger(req.limit??50)||req.limit<1||req.limit>50)return fail('BAD_LIMIT')
 const byRow=Array.isArray(req.rows),byX=Array.isArray(req.xRange),range=byRow?req.rows:req.xRange
 if(byRow===byX||range.length!==2||!range.every(Number.isFinite)||range[0]>range[1])return fail('BAD_SELECTOR')
 const [lo,hi]=range,readValue=scope==='raw'?original:value,x=series[j].x
 if(byRow&&(!range.every(Number.isInteger)||lo<0||hi>=values.length))return fail('BAD_SELECTOR')
 const hits=[]
 if(byX)for(let i=0;i<values.length;i++){
  const v=readValue(i,x)
  if(v!=null&&v>=lo&&v<=hi)hits.push(i)
 }
 const result=page(req,JSON.stringify([req.series,scope,byRow,range]),byRow?hi-lo+1:hits.length,r=>{
  const i=byRow?lo+r:hits[r]
  return {row:i,x:readValue(i,x),y:readValue(i,j),excluded:scope==='working'&&!!reasonAt(i,j)}
 },Math.min(req.limit??50,rowsBudget-rowsShared),base)
 if(result.ok){rowsShared+=result.returned;result.policy=policy()}
 return result
}
function preview(req){
 if(!['preview','apply'].includes(req.mode))return fail('BAD_MODE')
 if(!ed.hidden||$('preview').open||bodyRows.querySelector('input')||!caption.hidden||!pop.hidden||drag||yDrag||rectDrag||moving||mapping.open||$('binList').open||$('binPlan').open||$('publish').open)return fail('EDIT_IN_PROGRESS')
 if(!Array.isArray(req.ops)||!req.ops.length||req.ops.length>32)return fail('BAD_BATCH')
 const warnings=new Set(),targets=new Set()
 const allowed=(o,fields)=>Object.keys(o).every(k=>fields.includes(k))
 for(const [index,o] of req.ops.entries()){
  const invalid=()=>({...fail('INVALID_OP'),index,changed:0})
  if(!object(o))return invalid()
  if(o.op==='series.style'){
   if(!allowed(o,['op','id','color','widthPx'])||!series.some((_,j)=>sid(j)===o.id)||o.color===undefined&&o.widthPx===undefined)return invalid()
   if(o.color!==undefined&&(typeof o.color!=='string'||!/^#[0-9a-f]{6}$/i.test(o.color)))return invalid()
   if(o.widthPx!==undefined&&(!Number.isFinite(o.widthPx)||o.widthPx<.2||o.widthPx>16))return invalid()
   targets.add(o.id)
  }else if(o.op==='axis.range'){
   if(!allowed(o,['op','axis','min','max'])||!['x','y'].includes(o.axis)||![o.min,o.max].every(v=>Number.isFinite(v)&&valid(String(v)))||o.max-o.min<1e-100)return invalid()
   if(series.length>1)warnings.add(o.axis==='y'?'SHARED_Y_AXIS':'SHARED_X_AXIS')
   for(let i=o.axis==='x'?0:1;i<12;i+=2)if(data[i].t!==data[i].orig)warnings.add('CUSTOM_TICKS_RESET')
   targets.add('axis.'+o.axis)
  }else if(o.op==='text.set'){
   if(!allowed(o,['op','id','text'])||!['axis.x.title','axis.y.title','title'].includes(o.id)||typeof o.text!=='string'||!o.text.trim()||o.text.length>200)return invalid()
   targets.add(o.id)
  }else if(o.op==='points.exclude'||o.op==='points.restore'){
   if(!allowed(o,['op','id','rows','reason'])||!series.some((_,j)=>sid(j)===o.id)||!Array.isArray(o.rows)||o.rows.length!==2||!o.rows.every(Number.isInteger)||o.rows[0]<0||o.rows[1]>=values.length||o.rows[1]<o.rows[0]||o.rows[1]-o.rows[0]>=10000)return invalid()
   if(o.op==='points.exclude'&&(typeof o.reason!=='string'||!o.reason.trim()||o.reason.length>300))return invalid()
   targets.add(o.id);warnings.add('WORKING_POINTS_ONLY')
  }else return invalid()
 }
 return {...info(),mode:'preview',targets:[...targets],warnings:[...warnings],changed:0}
}
function dispatch(method,req={}){
 if(!stateStore.ready||stateStore.writing)return fail('NOT_READY')
 if(!object(req))return fail('BAD_REQUEST')
 if(method==='batch'&&req.mode==='apply')return apply(req)
 if(stateStore.dirty&&method!=='describe')return fail('UNSAVED_CHANGES')
 if(method==='describe'&&req.figure!=null&&req.figure!==figure())return fail('WRONG_FIGURE')
 if(method!=='describe'){
  if(req.figure!==figure())return fail('WRONG_FIGURE')
  if(req.ifRev!==rev())return {...fail('STALE_REVISION'),rev:rev(),changed:0}
 }
 return method==='describe'?describe(req):method==='query'?query(req):preview(req)
}
function candidate(req){
 const check=preview(req)
 if(!check.ok)return check
 const before=delta(data),items=structuredClone(data)
 for(const op of req.ops){
  const j=series.findIndex((_,i)=>sid(i)===op.id)
  switch(op.op){
   case 'series.style':{
    const label=items[legendStart+j]
    if(op.color!==undefined)label.lineColor=op.color
    if(op.widthPx!==undefined)label.width=op.widthPx
    break
   }
   case 'axis.range':{
    const k=op.axis==='x'?0:1,w=items.work??={}
    w['axis'+k]=[op.min,op.max,axis(k)[2]]
    for(let i=k;i<12;i+=2)Object.assign(items[i],{t:items[i].orig,x:initial[i].x,y:initial[i].y})
    break
   }
   case 'text.set':items[{'axis.x.title':12,'axis.y.title':13,title:14}[op.id]].t=op.text.trim();break
   case 'points.exclude':case 'points.restore':{
    const ids=[]
    for(let i=op.rows[0];i<=op.rows[1];i++)if(op.op==='points.restore'||cache[j].removed[i]!==2)ids.push(idOf(i,j))
    const w=items.work??={}
    modifyExclusions(w,ids,op.op==='points.exclude',op.reason||'')
    if(w.out&&!Object.keys(w.out).length)delete w.out
    if(!Object.keys(w).length)delete items.work
    break
   }
  }
 }
 const edits=delta(items)
 if(before.length>4194304||edits.length>4194304)return fail('UNDO_BUDGET')
 return {ok:true,before,edits,items,count:req.ops.length,warnings:check.warnings}
}
function canonical(value){
 if(Array.isArray(value))return value.map(canonical)
 if(object(value))return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]))
 return value
}
async function apply(input){
 if(!$('allowWrite').checked)return fail('WRITE_DISABLED')
 if(input.figure!==figure())return fail('WRONG_FIGURE')
 if(typeof input.requestId!=='string'||!/^[a-zA-Z0-9._:-]{1,96}$/.test(input.requestId))return fail('BAD_REQUEST_ID')
 if(typeof input.ifRev!=='string'||bytes(input)>16384||!Object.keys(input).every(k=>['mode','figure','ifRev','requestId','ops'].includes(k)))return fail('BAD_REQUEST')
 if(!ed.hidden||bodyRows.querySelector('input')||!caption.hidden||!pop.hidden||drag||yDrag||rectDrag||moving||mapping.open||$('binList').open||$('binPlan').open||$('publish').open)return fail('EDIT_IN_PROGRESS')
 const req=structuredClone(input),hash=await digest(encoder.encode(JSON.stringify(canonical(req))))
 if(req.figure!==figure()||unsaved.size||badRecords.has(key))return fail('NOT_READY')
 return stateStore.apply(req,hash,()=>candidate(req))
}
const ai=Object.freeze({describe:req=>dispatch('describe',req),query:req=>dispatch('query',req),batch:req=>dispatch('batch',req)})
window.TwoFig=Object.freeze({version,summary,ai})
})()
