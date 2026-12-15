// TwoFig 1.2 — immutable source bytes, stable column references and per-figure views.
let missingSource=false,busy=false,draft=null,dbPromise
const mapping=typeof document==='undefined'?null:$('mapping')
function database(){
 if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
  const req=indexedDB.open('TwoFig.sources',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('bytes')
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(new Error('浏览器数据库不可用'))
 })
 return dbPromise
}
async function bytesFor(hash,bytes){
 if(shared)return shared.api('source/'+hash,bytes,true)
 const db=await database()
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('bytes',bytes?'readwrite':'readonly'),store=tx.objectStore('bytes')
  const r=bytes?store.put(bytes,hash):store.get(hash)
  tx.oncomplete=()=>resolve(r.result)
  tx.onabort=()=>reject(new Error('原始数据读写失败，请检查浏览器存储空间'))
 })
}
async function digest(bytes){
 const hash=await crypto.subtle.digest('SHA-256',bytes)
 return [...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,'0')).join('')
}
function valid(s){return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)&&Number.isFinite(+s)&&Math.abs(+s)<=1e100}
function splitRow(line,sep){
 if(sep==='space')return line.trim().split(/\s+/)
 if(!line.includes('"'))return line.split(sep).map(v=>v.trim())
 let v='',quote=false
 const cells=[]
 for(let i=0;i<line.length;i++){
  const c=line[i]
  if(c==='"'){
   if(quote&&line[i+1]==='"'){v+='"';i++}else quote=!quote
  }else if(!quote&&c===sep){cells.push(v.trim());v=''}else v+=c
 }
 if(quote)throw Error('引号未闭合或存在跨行字段，请整理为每行一条记录')
 cells.push(v.trim());return cells
}
function parseTable(bytes,options){
 const text=new TextDecoder(options.encoding,{fatal:true}).decode(bytes)
 if(text.includes('\0'))throw Error('请检查文件编码，或另存为 UTF-8 CSV')
 const lines=text.split(/\r\n?|\n/).filter(s=>s.trim())
 if(!lines.length)throw Error('空文件')
 let sep=options.sep
 if(sep==='auto'){
  sep=['\t',',',';'].sort((a,b)=>splitRow(lines[0],b).length-splitRow(lines[0],a).length)[0]
  if(splitRow(lines[0],sep).length===1)sep='space'
 }
 const rows=lines.map(line=>splitRow(line,sep))
 const head=options.header?rows.shift():[]
 if(!rows.length)throw Error('没有数据行')
 const width=rows.reduce((n,row)=>Math.max(row.length,n),head.length)
 if(width<2)throw Error('未识别到两列，请检查分隔符')
 const fields=Array.from({length:width},(_,i)=>{
  const name=head[i]||'列 '+(i+1),unit=name.match(/[（(\[]([^）)\]]+)[）)\]]\s*$/)?.[1]||''
  return {id:'c'+i,name,unit,n:0,missing:0,invalid:0}
 })
 for(const row of rows)for(let i=0;i<width;i++){
  const t=row[i]||'',f=fields[i]
  if(!t||/^(?:NA|N\/A|NaN|null)$/i.test(t)){f.missing++;row[i]=null}
  else if(valid(t)){f.n++;row[i]=Number(t)}
  else f.invalid++
 }
 return {fields,rows,options:{...options,sep}}
}
function usable(f){return f.n>0&&!f.invalid}
function previewFile(guess=false){
 const {bytes}=draft
 $('mapError').textContent='';$('peek').replaceChildren();$('bindings').replaceChildren()
 $('summary').textContent='';$('confirmMap').disabled=true
 try{
  const options={encoding:$('encoding').value,sep:$('delimiter').value==='tab'?'\t':$('delimiter').value,header:$('heading').checked}
  if(guess){
   const first=new TextDecoder(options.encoding).decode(bytes.slice(0,8192)).trim().split(/[\r\n]/)[0]
   options.header=$('heading').checked=first.split(/[,;\t ]+/).some(t=>t&&!valid(t.replaceAll('"','')))
  }
  const table=parseTable(bytes,options),{fields,rows}=table;draft.table=table
  const el=document.createElement('table'),header=el.createTHead().insertRow()
  for(const f of fields){const th=document.createElement('th');th.textContent=f.name;header.append(th)}
  const tbody=el.createTBody()
  for(const row of rows.slice(0,4)){const tr=tbody.insertRow();for(const v of row)tr.insertCell().textContent=v??'—'}
  $('peek').append(el)
  const choices=fields.filter(usable)
  $('summary').textContent=rows.length+' 行 · '+fields.length+' 列 · '+choices.length+' 个数值列。非数值列保留在原文件中。'
  if(choices.length<2)throw Error('需要至少两列数值，请检查表头、编码和分隔符')
  for(const f of choices){
   const row=document.createElement('div'),label=document.createElement('label'),check=document.createElement('input'),select=document.createElement('select')
   check.type='checkbox';check.value=f.id;check.checked=f!==choices[0]
   label.append(check,' Y · '+f.name+'（'+f.n+' 点）')
   for(const x of choices)if(x!==f)select.add(new Option('X · '+x.name+' ['+(+x.id.slice(1)+1)+']',x.id))
   select.setAttribute('aria-label',f.name+' 的横坐标')
   row.append(label,select);$('bindings').append(row)
  }
  $('confirmMap').disabled=false
 }catch(e){$('mapError').textContent=e.message}
}
function openMapping(bytes,name,options){
 draft={bytes,name}
 $('fileName').textContent=name;$('newTitle').value=name.replace(/\.[^.]+$/,'')
 $('encoding').value=options?.encoding||'utf-8'
 $('delimiter').value=options?.sep==='\t'?'tab':options?.sep||'auto'
 $('heading').checked=options?.header??true
 mapping.showModal();previewFile(!options)
}
if(mapping){
$('importBtn').onclick=()=>$('sourceFile').click()
$('sourceFile').onchange=async e=>{
 const file=e.target.files[0];e.target.value=''
 if(file)try{openMapping(await file.arrayBuffer(),file.name)}catch(err){notify('读取失败 · '+err.message)}
}
$('cancelMap').onclick=()=>mapping.close()
mapping.onclose=()=>{if(!mapping.open)draft=null}
for(const name of ['encoding','delimiter','heading'])$(name).onchange=()=>previewFile()
$('selectAll').onclick=()=>{for(const box of $('bindings').querySelectorAll('input'))box.checked=true}
$('selectNone').onclick=()=>{for(const box of $('bindings').querySelectorAll('input'))box.checked=false}
$('reuse').onclick=async()=>{
 if(!source)return
 const m=source.model
 try{
  const bytes=await bytesFor(m.hash)
  if(!bytes||await digest(bytes)!==m.hash)throw Error('原始文件校验失败')
  openMapping(bytes,m.name,m.options)
  const current=new Map(m.bindings.map(b=>[b.y,b.x]))
  for(const box of $('bindings').querySelectorAll('input')){
   box.checked=current.has(box.value)
   if(box.checked)box.parentElement.nextElementSibling.value=current.get(box.value)
  }
 }catch(e){notify(e.message)}
}
}
function limits(lo,hi){
 const p=hi===lo?(Math.abs(hi)*.05||1):(hi-lo)*.035
 const target=(hi-lo+2*p)/6,scale=10**Math.floor(Math.log10(target))
 const step=([1,2,2.5,5,10].find(s=>s*scale>=target)||10)*scale
 if(!step||step<Number.EPSILON*Math.max(Math.abs(lo),Math.abs(hi)))return [lo-p,hi+p,5]
 const a=Math.floor((lo-p)/step),b=Math.ceil((hi+p)/step)
 return [a*step,b*step,Math.min(10,Math.max(1,b-a))]
}
function layoutLegend(items,count){
 const ctx=document.createElement('canvas').getContext('2d')
 let size=32,rows
 do{
  ctx.font='bold '+size+'px Arial,Microsoft YaHei,sans-serif'
  rows=[{width:0,entries:[]}]
  for(let i=0;i<count;i++){
   const a=items[15+i],w=ctx.measureText(a.t).width
   let row=rows.at(-1)
   if(row.width&&row.width+w+55>616){row={width:0,entries:[]};rows.push(row)}
   row.entries.push([a,w]);row.width+=w+55
  }
  if(rows.length*size*1.2<=118&&rows.every(r=>r.width<=616)||size<=12)break
  size-=2
 }while(true)
 rows.forEach((row,k)=>{
  let x=448-row.width/2+11
  for(const [a,w] of row.entries){a.s=size;a.x=x+33+w/2;a.y=85+k*size*1.2;x+=w+55}
 })
}
function planFor(model,table,statsOnly=false){
 if(model.schema!==2||!model.bindings?.length)throw Error('数据版本或曲线配置无效')
 const fields=new Map(table.fields.map(f=>[f.id,f]))
 const bindings=model.bindings
 const ids=[bindings[0].x,...bindings.map(b=>b.y)]
 for(const b of bindings)if(!ids.includes(b.x))ids.push(b.x)
 if(new Set(ids).size!==ids.length)throw Error('同一列不能同时作为 X 和 Y，请取消多选的 X 列')
 const columns=ids.map(id=>{
  const f=fields.get(id)
  if(!f||!usable(f))throw Error('列不可用 · '+id)
  const index=+id.slice(1)
  return {...f,data:table.rows.map(row=>row[index])}
 })
 const links=bindings.map((b,j)=>({id:b.id,x:ids.indexOf(b.x)-1,y:j}))
 const labels=statsOnly?[]:structuredClone(demoLabels.slice(0,15)),pairs=[],low=[Infinity,Infinity],high=[-Infinity,-Infinity]
 const units=new Set(),xUnits=new Set()
 const names=links.map((s,j)=>columns[j+1].name)
 const stride=Math.min(31,280/Math.min(links.length,12))
 const src={model,columns}
 links.forEach((s,j)=>{
  const x=columns[s.x+1],y=columns[j+1]
  units.add(y.unit);xUnits.add(x.unit)
  let count=0
  for(let i=0;i<table.rows.length;i++){
   const u=x.data[i],v=y.data[i]
   if(u==null||v==null)continue
   count++;low[0]=Math.min(u,low[0]);high[0]=Math.max(u,high[0]);low[1]=Math.min(v,low[1]);high[1]=Math.max(v,high[1])
  }
  if(!count)throw Error(y.name+' 无有效的 X/Y 数据对')
  pairs.push(count)
  if(statsOnly)return
  const t=names.filter(n=>n===y.name).length>1?y.name+' ['+(+y.id.slice(1)+1)+']':y.name
  labels.push({...demoLabels[15],t,orig:t,x:251+Math.floor(j/12)*185,y:87+j%12*stride,s:32,seriesId:s.id,dots:count===1})
 })
 if(units.size>1||xUnits.size>1)throw Error('所选列的单位不一致，请分图绘制。不会自动换算单位。')
 if(statsOnly)return pairs
 function title(i,t){labels[i].orig=labels[i].t=t}
 title(12,links.every(s=>s.x===-1)?columns[0].name:'X'+(columns[0].unit?' ('+columns[0].unit+')':''))
 title(13,links.length===1?columns[1].name:'Y'+(columns[1].unit?' ('+columns[1].unit+')':''))
 title(14,model.title)
 const ranges=low.map((l,i)=>limits(l,high[i]))
 layoutLegend(labels,links.length)
 return {source:src,labels,links,ranges}
}
async function prepareFigure(f){
 const m=f.model
 if(!m)return {source:null,labels:demoLabels,links:[{x:-1},{x:-1}],ranges:[[0,100,5],[0,1,5]]}
 const bytes=await bytesFor(m.hash)
 if(!bytes||await digest(bytes)!==m.hash)throw Error('原始文件缺失或校验失败，未覆盖图件')
 return planFor(m,parseTable(bytes,m.options))
}
function defaultColor(j){return palette[j]||'#'+((0x245083+j*0x754291)&0xffffff).toString(16).padStart(6,'0')}
function installPlan(plan,f){
 source=plan.source;series=plan.links;slots=source?source.columns.length-1:series.length
 values=source?{length:source.columns[0].data.length}:demoRows
 initial.splice(0,initial.length,...structuredClone(plan.labels))
 defaults.splice(0,2,...plan.ranges)
 cache.length=coords.length=0;sourceRevision++;lastSheet=''
 const lines=$('lines')
 while(lines.children.length>7)lines.lastChild.remove()
 colors.length=0
 series.forEach((s,j)=>{
  const c=defaultColor(j)
  colors.push(c);path('',c,3);lines.lastChild.dataset.line=j;path('',c,3)
 })
 const headers=source?source.columns.map(c=>c.name):['Time (s)','A (a.u.)','B (a.u.)']
 const head=sheet.querySelector('thead tr');head.replaceChildren()
 for(const title of ['#',...headers]){const th=document.createElement('th');th.textContent=th.title=title;head.append(th)}
 sheet.querySelector('table').style.minWidth=(headers.length*135+55)+'px'
 sheet.scrollTop=sheet.scrollLeft=0
 $('reuse').hidden=!source
 $('sourceInfo').textContent=source?source.model.name+' · '+values.length+' 行 · '+series.length+' 条曲线':'合成示例'
 $('sourceInfo').title=source?'SHA-256 '+source.model.hash:''
}
if(mapping){
$('confirmMap').onclick=async()=>{
 const d=draft,button=$('confirmMap')
 button.disabled=true
 mapping.inert=true
 try{
  finish()
  if(shared)await shared.drain()
  if(!flush()||badRecords.has(baseKey+'.book'))throw Error('请先解决当前项目的存储问题')
  const bindings=[...$('bindings').querySelectorAll('input:checked')].map(el=>({id:'series-'+el.value,y:el.value,x:el.parentElement.nextElementSibling.value}))
  if(!bindings.length)throw Error('请至少勾选一列 Y')
  const title=$('newTitle').value.trim()||d.name
  const model={schema:2,hash:await digest(d.bytes),name:d.name,title,options:d.table.options,bindings,created:new Date().toISOString()}
  const plan=planFor(model,d.table)
  await bytesFor(model.hash,d.bytes)
  const f={id:'.'+crypto.randomUUID(),folder:$('folder').value===''?book.folders.length:+$('folder').value,model}
  if(!await publishNew(f,{'.title':title},plan))throw Error('创建失败，原图已保留')
  $('search').value='';drawTree();mapping.close()
 }catch(e){$('mapError').textContent=e.message}
 finally{mapping.inert=false;button.disabled=false}
}
}
async function startWorkspace(){
 if(badRecords.has(baseKey+'.book')){
  lockMissing(true,false);$('tree').replaceChildren();$('library').inert=true;$('importBtn').disabled=true
  $('status').textContent='项目索引异常，暂停加载。请导出异常记录后修复。';return
 }
 if(book.current===null){
  lockMissing(true,false);drawTree();$('emptyState').hidden=false;$('sourceInfo').textContent='尚未选择原图'
  $('status').textContent='请选择导入数据或恢复图件';document.querySelector('main').classList.remove('wide');return
 }
 const f=book.figs.find(f=>f.id===book.current)
 if(badRecords.has(key)){lockMissing(true,false);notify('图件记录异常，已保留原记录。可切换其他图。');return}
 $('pointNote').disabled=badRecords.has(key+'.points')
 if($('pointNote').disabled)notify('单点备注异常，已停用备注编辑')
 {
  if(await switchFig(f,null,true)){resize();return}
  const absent=$('status').textContent.includes('原始文件缺失或校验失败')
  lockMissing(true,absent);if(absent)notify('原文件缺失或校验失败，请重新关联原文件')
  return
 }
}

function lockMissing(on,allowRestore=true){
 missingSource=on
 $('emptyState').hidden=true
 $('recover').hidden=!on||!allowRestore
 for(const el of document.querySelectorAll('main section,main aside:last-child')){el.inert=on;el.style.visibility=on?'hidden':''}
 for(const id of ['copyPpt','previewBtn','duplicate','createFig','folder','goTable'])$(id).disabled=on
 if(on)$('sourceInfo').textContent=allowRestore?'请选择与导入时内容一致的原文件。':'本地记录异常，已停止加载当前图。'
}
if(mapping){
$('recover').onclick=()=>$('matchFile').click()
$('matchFile').onchange=async e=>{
 const file=e.target.files[0];e.target.value=''
 if(!file)return
 try{
  const f=book.figs.find(v=>v.id===book.current),bytes=await file.arrayBuffer()
  if(await digest(bytes)!==f.model.hash)throw Error('内容校验不匹配，未替换任何数据')
  await bytesFor(f.model.hash,bytes)
  await switchFig(f,null,true)
 }catch(err){notify(err.message)}
}
}
if(typeof module!=='undefined')module.exports={parseTable,planFor}
