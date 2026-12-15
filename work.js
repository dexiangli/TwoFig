// Only changed cells, exclusions and axis settings are stored alongside each figure.
const pop=$('pop'),tools=$('tools'),bodyRows=$('rows'),chart=$('chart')
let soloIndex=null
function isHidden(j){return soloIndex===null?!!curve(j).hidden:soloIndex!==j}
function singleLine(j){
 closePanel();clearPoint()
 soloIndex=soloIndex===j?null:j
 paint()
 notify(soloIndex===null?'已恢复之前的曲线显示':'只看 '+curve(j).t+' · 再次右键或按 Esc 退出')
}
chart.addEventListener('contextmenu',e=>{
 const m=e.target.dataset
 const j=m.point!=null?+m.point.split(',')[1]:m.series!=null?+m.series:m.line!=null?+m.line:m.i!=null&&+m.i>=legendStart&&+m.i<legendStart+series.length?+m.i-legendStart:null
 if(j!==null){e.preventDefault();singleLine(j)}
})
const defaults=[[0,100,5],[0,1,5]]
let moveY=false,yDrag=null,raw=false,onlyOut=false,selection=[],boxing=false,rectDrag=null,coords=[[],[]],lastSheet=''
const idOf=(i,j)=>i+','+j
const original=(i,j)=>source?source.columns[j+1].data[i]:j<0?i:values[i][j]
const value=(i,j)=>data.work?.cells?.[idOf(i,j)]??original(i,j)
// Legacy sparse exclusions remain readable. New edits group adjacent rows by reason.
function reasonAt(i,j){
 const ranges=data.work?.ranges?.[j]
 if(!ranges)return data.work?.out?.[i+','+j]
 let lo=0,hi=ranges.length
 while(lo<hi){const m=(lo+hi)>>1;if(ranges[m][1]<i)lo=m+1;else hi=m}
 return ranges[lo]?.[0]<=i?ranges[lo][2]:undefined
}
function reasonFor(id){const n=id.indexOf(',');return reasonAt(+id.slice(0,n),+id.slice(n+1))}
const out=id=>!!reasonFor(id)
function exclusionCount(){
 let count=Object.keys(data.work?.out||{}).length
 for(const list of Object.values(data.work?.ranges||{}))for(const [a,b] of list)count+=b-a+1
 return count
}
function excludedRows(){
 const rows=new Set(Object.keys(data.work?.out||{}).map(id=>parseInt(id)))
 for(const list of Object.values(data.work?.ranges||{}))for(const [a,b] of list)for(let i=a;i<=b;i++)rows.add(i)
 return [...rows].sort((a,b)=>a-b)
}
let fitStamp='',fitted
function axis(k){
 if(data.work?.['axis'+k])return data.work['axis'+k]
 if(!source||!data.work?.cells)return defaults[k]
 const stamp=sourceRevision+'-'+workRevision
 if(stamp!==fitStamp){
  fitted=defaults.map(r=>[...r])
  for(const [id,v] of Object.entries(data.work.cells)){
   const col=+id.split(',')[1],a=col<0||col>=series.length?0:1
   const r=fitted[a]
   r[0]=Math.min(v,r[0]);r[1]=Math.max(v,r[1])
  }
  fitted=fitted.map((r,i)=>r[0]===defaults[i][0]&&r[1]===defaults[i][1]?r:limits(r[0],r[1]))
  fitStamp=stamp
 }
 return fitted[k]
}
const fmt=v=>String(+v.toPrecision(10))
function notify(t){$('status').textContent=t;$('status').style.color='#225b9c'}
function svgNode(tag,attrs,parent=tools){
 const el=document.createElementNS(ns,tag)
 for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v)
 parent.append(el);return el
}
function commit(fn){
 const before=structuredClone(data),w=data.work??={}
 fn(w);workRevision++
 for(const k of ['cells','out'])if(w[k]&&!Object.keys(w[k]).length)delete w[k]
 if(!Object.keys(w).length)delete data.work
 change(before)
}
function writeCell(w,i,j,v){
 const cells=w.cells??={},id=idOf(i,j)
 if(v===original(i,j))delete cells[id];else cells[id]=v
}
function exclude(ids,flag,reason){
 if(flag&&!reason.trim()){notify('请填写排除原因');return}
 closePanel()
 if(ids.length>2000)selection=[]
 commit(w=>modifyExclusions(w,ids,flag,reason))
}
function modifyExclusions(w,ids,flag,reason){
  const changes=new Map()
  for(const id of ids){
   const split=id.indexOf(','),i=+id.slice(0,split),j=+id.slice(split+1)
   if(!changes.has(j))changes.set(j,[])
   changes.get(j).push(i)
  }
  const ranges=w.ranges??={},why=reason.trim()
  for(const [j,rows] of changes){
   const reasons=[]
   for(const [a,b,r] of ranges[j]||[])for(let i=a;i<=b;i++)reasons[i]=r
   if(w.out)for(const id of Object.keys(w.out))if(id.endsWith(','+j)){reasons[parseInt(id)]=w.out[id];delete w.out[id]}
   for(const i of rows)if(flag)reasons[i]??=why;else reasons[i]=undefined
   const runs=[]
   for(let i=0;i<reasons.length;i++)if(reasons[i]){
    const a=i,r=reasons[i]
    while(reasons[i+1]===r)i++
    runs.push([a,i,r])
   }
   if(runs.length)ranges[j]=runs;else delete ranges[j]
  }
  if(!Object.keys(ranges).length)delete w.ranges
}
// Keep the source index for hit tests. Only the screen path is reduced.
const cache=[null,null]
function geometry(j){
 const a=curve(j),stamp=[key,sourceRevision,workRevision,!!a.bridge].join(":")
 if(cache[j]?.stamp===stamp)return cache[j]
 const [xl,xh]=axis(0),[yl,yh]=axis(1),n=values.length
 const x=new Float64Array(n),y=new Float64Array(n),removed=new Uint8Array(n)
 const cells=data.work?.cells,exclusions=data.work?.out
 const large=n>2000,indices=[]
 let bucket,first=-1,min,max,last,ordered=true
 function flush(){
  if(first<0)return
  indices.push(first)
  const lo=Math.min(min,max),hi=Math.max(min,max)
  if(lo>first&&lo<last)indices.push(lo)
  if(hi>lo&&hi<last)indices.push(hi)
  if(last!==first)indices.push(last)
  first=-1
 }
 for(let i=0;i<n;i++){
  const u=cells?.[i+','+series[j].x]??original(i,series[j].x),v=cells?.[i+','+j]??original(i,j)
  if(!Number.isFinite(u)||!Number.isFinite(v)){x[i]=y[i]=NaN;removed[i]=2;ordered=false;flush();indices.push(i);continue}
  x[i]=104+638*((u-xl)/(xh-xl));y[i]=400-335*((v-yl)/(yh-yl))
  if(i&&x[i]<x[i-1])ordered=false
  if(data.work?.ranges?.[j]?reasonAt(i,j):exclusions?.[i+','+j]){removed[i]=1;flush();if(!large||i===0||removed[i-1]!==1||Math.abs(x[i]-x[indices.at(-1)])>=3)indices.push(i);continue}
  if(!large){indices.push(i);continue}
  const column=Math.max(102,Math.min(744,Math.floor(x[i])))
  if(first<0||column!==bucket){flush();first=min=max=i;bucket=column}
  if(y[i]<y[min])min=i
  if(y[i]>y[max])max=i
  last=i
 }
 flush()
 function point(i){
  return {i,j,id:idOf(i,j),x:x[i],y:y[i],visible:!isHidden(j)&&x[i]>=103.9999&&x[i]<=742.0001&&y[i]>=64.9999&&y[i]<=400.0001}
 }
 const singles=[]
 let single=-1
 for(let i=0;i<n;i++){
  if(removed[i]===1&&a.bridge)continue
  if(removed[i]){if(single>=0)singles.push(single);single=-1}
  else single=single===-1?i:-2
 }
 if(single>=0)singles.push(single)
 function trace(full){
  let d='',join=false
  const len=full?n:indices.length
  for(let r=0;r<len;r++){
   const i=full?r:indices[r]
   if(removed[i]){if(removed[i]===2||!a.bridge)join=false;continue}
   d+=(join?'L':'M')+x[i]+' '+y[i];join=true
  }
  return d
 }
 function nearest(pt){
  let best=Infinity,index=-1,start=0
  if(ordered){
   let end=n
   while(start<end){const mid=(start+end)>>1;if(x[mid]<pt.x)start=mid+1;else end=mid}
  }
  function scan(i,step){
   for(;i>=0&&i<n;i+=step){
    const dx=(x[i]-pt.x)**2
    if(ordered&&dx>best)break
    if(removed[i]||x[i]<104||x[i]>742||y[i]<65||y[i]>400)continue
    const d=dx+(y[i]-pt.y)**2
    if(d<best){best=d;index=i}
   }
  }
  scan(start,1);if(ordered)scan(start-1,-1)
  return index<0?null:point(index)
 }
 return cache[j]={stamp,x,y,removed,point,trace,nearest,singles,singleSet:new Set(singles),d:trace(false),sample:indices.map(point)}
}
function fullVector(svg){
 for(let j=0;j<series.length;j++){
  if(isHidden(j))continue
  const g=geometry(j),a=curve(j)
  if(a.mode!=='points')svg.querySelector('[data-line="'+j+'"]').setAttribute('d',g.trace(true))
  if(!a.dots&&a.mode!=='points')continue
  const group=svg.querySelector('#symbols g')
  group.querySelectorAll('[data-dot="'+j+'"]').forEach(el=>el.remove())
  let d=''
  const r=a.radius||3
  for(let i=0;i<values.length;i++){
   if(g.removed[i])continue
   const x=g.x[i],y=g.y[i]
   if(x<104||x>742||y<65||y>400)continue
   d+='M'+(x-r)+' '+y+'a'+r+' '+r+' 0 1 0 '+2*r+' 0a'+r+' '+r+' 0 1 0 '+(-2*r)+' 0'
  }
  svgNode('path',{d,fill:a.lineColor||colors[j]},group)
 }
}
function renderWork(){
 tools.replaceChildren();$('symbols').replaceChildren()
 const [xl,xh]=axis(0),[yl,yh]=axis(1)
 const lineNodes=$('lines').children
 for(let i=0;i<6;i++)lineNodes[i+1].setAttribute('d','')
 for(let k=0;k<2;k++){
  const [lo,hi,n]=axis(k)
  for(let i=0;i<=Math.max(5,n);i++){
   const a=data[i*2+k],x=k?72:104+638*i/n,y=k?400-335*i/n:424
   const label=i<=5?$('labels').children[i*2+k]:svgNode('text',{x,y,fill:data[k].c,'font-size':data[k].s,'text-anchor':'middle','dominant-baseline':'central','data-axis':k},$('labels'))
   if(i>n){label.setAttribute('display','none');continue}
   if(source||data.work?.['axis'+k]){
    const tx=x+(i<=5?a.x-initial[i*2+k].x:0),ty=y+(i<=5?a.y-initial[i*2+k].y:0)
    label.setAttribute('x',tx);label.setAttribute('y',ty)
    label.textContent=i<=5&&a.t!==a.orig?a.t:fmt(lo+(hi-lo)*i/n)
   }
   svgNode('path',{d:k?'M104 '+y+'h-7':'M'+x+' 400v7',stroke:'#192330','stroke-width':1.6},$('symbols'))
  }
 }
 // Ticks extend outside the plot; only the actual curves and markers are clipped.
 $('symbols').removeAttribute('clip-path')
 const markers=svgNode('g',{'clip-path':'url(#plotClip)'},$('symbols'))
 for(let j=0;j<series.length;j++){
  const a=curve(j),color=a.lineColor||colors[j],line=$('lines').querySelector('[data-line="'+j+'"]')
  const g=geometry(j),d=g.d
  line.nextElementSibling.setAttribute('d','M'+(a.x-99)+' '+a.y+'h40')
  coords[j]=g.sample
  if(!isHidden(j)&&!a.dots&&a.mode!=='points')for(const i of g.singles){
   svgNode('circle',{cx:g.x[i],cy:g.y[i],r:a.radius||3,fill:color,'data-single':j},markers)
  }
  if(!isHidden(j)&&(a.dots||a.mode==='points'))for(const pt of g.sample){
   if(pt.x>=104&&pt.x<=742&&pt.y>=65&&pt.y<=400&&!g.removed[pt.i])svgNode('circle',{cx:pt.x,cy:pt.y,r:a.radius||3,fill:color,'data-dot':j},markers)
  }
  line.setAttribute('clip-path','url(#plotClip)')
  line.setAttribute('d',a.mode==='points'?'':d)
  for(const p of [line,line.nextElementSibling]){
   p.setAttribute('stroke-width',a.width||3)
   p.setAttribute('stroke-dasharray',a.mode==='dash'?'9 6':'none')
  }
  if(!isHidden(j)){
   if(a.mode==='points'||a.dots){
    for(const offset of [-14,0,14])svgNode('circle',{cx:a.x-79+offset,cy:a.y,r:a.radius||3,fill:color},$('symbols'))
   }
   line.nextElementSibling.setAttribute('opacity',a.mode==='points'?0:1)
   svgNode('path',{d,stroke:'transparent',fill:'none','stroke-width':13,'clip-path':'url(#plotClip)','data-series':j})
   let lastMark=-Infinity
   for(const pt of coords[j])if(pt.x>=104&&pt.x<=742&&pt.y>=65&&pt.y<=400&&(values.length<=2000||g.removed[pt.i]||g.singles.length&&g.singleSet.has(pt.i))){
    const removed=out(pt.id)
    if(removed&&values.length>2000){if(Math.abs(pt.x-lastMark)<3)continue;lastMark=pt.x}
    svgNode('circle',{cx:pt.x,cy:pt.y,r:removed?4.5:4,fill:removed?'white':'transparent',stroke:removed?'#bc4141':'none','stroke-width':2,'data-point':pt.id})
   }
  }
 }
 for(const [k,d] of ['M104 400H742','M104 65V400'].entries())svgNode('path',{d,fill:'none',stroke:'transparent','stroke-width':12,'data-axis':k})
 if(values.length<=2000)for(const el of [...tools.querySelectorAll('[data-point]')])tools.append(el)
 if(boxing)svgNode('rect',{x:104,y:65,width:638,height:335,fill:'transparent',cursor:'crosshair','data-box':1})
 renderSheet();showSelection()
}
let selectedIds=new Set(),filtered=null,windowStart=-1,windowEnd=-1,frame=0
const sheet=$('sheet'),rowHeight=26
function mounted(i){return bodyRows.querySelector('tr[data-row="'+i+'"]')}
function locateSelected(){
 if(!selection.length)return
 const i=+selection[0].split(',')[0]
 if(onlyOut&&!filtered.includes(i)){onlyOut=false;renderSheet()}
 goRow(i)?.scrollIntoView({block:'center'})
}
function goRow(i){
 const pos=filtered?filtered.indexOf(i):i
 if(pos<0||i>=values.length)return
 if(!mounted(i)){sheet.scrollTop=Math.max(0,pos*rowHeight-sheet.clientHeight/2);drawRows()}
 return mounted(i)
}
function drawRows(force=false){
 const total=filtered?filtered.length:values.length
 const first=total<=200?0:Math.max(0,Math.floor(sheet.scrollTop/rowHeight)-12)
 const end=total<=200?total:Math.min(total,first+Math.ceil(sheet.clientHeight/rowHeight)+26)
 if(!force&&first===windowStart&&end===windowEnd)return
 const active=document.activeElement,focus=active?.tagName==='TD'&&bodyRows.contains(active)?cellPos(active):null
 const input=bodyRows.querySelector('input')
 if(input){input.blur();if(input.isConnected)return}
 windowStart=first;windowEnd=end
 const frag=document.createDocumentFragment()
 function spacer(rows){
  if(rows<=0)return
  const tr=document.createElement('tr'),c=tr.insertCell()
  c.colSpan=slots+2;c.style.cssText='border:0;padding:0;height:'+rows*rowHeight+'px'
  frag.append(tr)
 }
 spacer(first)
 const selected=selectedIds
 for(let r=first;r<end;r++){
  const i=filtered?filtered[r]:r,row=document.createElement('tr')
  row.dataset.row=i;row.insertCell().textContent=i+1
  for(let j=-1;j<slots;j++){
   const c=row.insertCell(),id=idOf(i,j),v=value(i,j),changed=v!==original(i,j)
   c.tabIndex=0;c.textContent=String((raw?original(i,j):v)??'')
   c.classList.toggle('changed',!raw&&changed);c.classList.toggle('out',!raw&&out(id))
   c.classList.toggle('marked',!!pointNotes[id]);c.classList.toggle('picked',selected.has(id))
   c.title=v==null?'缺测，双击补值':raw?'原始值（只读） '+original(i,j):['当前值 '+v,pointNotes[id],out(id)?'已排除 · '+reasonFor(id):'',changed?'原值 '+original(i,j):'','双击编辑'].filter(Boolean).join(' · ')
  }
  frag.append(row)
 }
 spacer(total-end);bodyRows.replaceChildren(frag)
 if(focus)mounted(focus[0])?.cells[focus[1]+2]?.focus({preventScroll:true})
}
function queueRows(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;drawRows()})}
sheet.addEventListener('scroll',queueRows,{passive:true})
new ResizeObserver(queueRows).observe(sheet)
function renderSheet(){
 const stamp=[key,sourceRevision,workRevision,raw,onlyOut].join(':')
 if(stamp===lastSheet)return
 lastSheet=stamp
 const n=exclusionCount()
 if(!n)onlyOut=false
 if(!!filtered!==onlyOut)sheet.scrollTop=0
 filtered=onlyOut?excludedRows():null
 drawRows(true)
 $('counts').textContent=values.length.toLocaleString()+' 行 × '+(slots+1)+' 列'+(raw?' · 只读':'')
 $('excluded').textContent='已排除 '+n
 $('excluded').classList.toggle('active',onlyOut);$('restoreAll').hidden=!onlyOut||!n
 $('raw').textContent=raw?'返回工作表':'原始快照'
 if(onlyOut&&!n){onlyOut=false;renderSheet()}
}
function clearPoint(){selection=[];showSelection()}
function showSelection(){
 selectedIds=new Set(selection)
 tools.querySelectorAll('.ring').forEach(e=>e.remove())
 bodyRows.querySelectorAll('.picked').forEach(e=>e.classList.remove('picked'))
 pointId=selection.length===1?selection[0]:null
 $('pointBox').hidden=!selection.length
 if(!selection.length)return
 const selected=selectedIds
 for(const row of bodyRows.querySelectorAll('tr[data-row]'))for(let j=0;j<series.length;j++){
  if(selected.has(idOf(row.dataset.row,j)))row.cells[j+2].classList.add('picked')
 }
 const stride=Math.max(1,Math.ceil(selection.length/300))
 for(let n=0;n<selection.length;n+=stride){
  const [i,j]=selection[n].split(',').map(Number),p=cache[j].point(i)
  if(p.visible)svgNode('circle',{class:'ring',cx:p.x,cy:p.y,r:7,fill:'none',stroke:'#225b9c','stroke-width':2,'pointer-events':'none'})
 }
 const removed=selection.filter(out).length
 $('pointInfo').textContent='选中 '+selection.length+' 点，已排除 '+removed
 if(pointId){
  const [i,j]=pointId.split(',').map(Number)
  $('pointInfo').textContent=curve(j).t+' · '+(source?source.columns[series[j].x+1].name+' = ':'')+fmt(value(i,series[j].x))+(source?' · ':' s · ')+fmt(value(i,j))+(out(pointId)?' · 已排除，'+reasonFor(pointId):'')
 }
 $('pointNote').hidden=!pointId;$('pointNote').value=pointNotes[pointId]||''
 $('togglePoint').textContent=removed===selection.length?'恢复选中点':'排除选中点'
 $('resetPoint').disabled=raw
 $('togglePoint').disabled=raw
}
function pick(i,j){selection=[idOf(i,j)];showSelection();$('pointBox').parentElement.scrollTop=0}
$('togglePoint').onclick=()=>{
 if(selection.every(out))exclude(selection,false,'')
 else exclusionPanel(selection,$('togglePoint').getBoundingClientRect())
}
$('resetPoint').onclick=()=>commit(w=>selection.forEach(id=>{if(w.cells)delete w.cells[id]}))
$('raw').onclick=()=>{raw=!raw;onlyOut=false;setMode(false);clearPoint();renderSheet()}
$('excluded').onclick=()=>{raw=false;onlyOut=!onlyOut;renderSheet();fold(false)}
$('restoreAll').onclick=e=>{
 const count=exclusionCount()
 panel('恢复本图全部 '+count+' 个排除点',e.target.getBoundingClientRect(),'<p>保留已修改的数值和单点备注。可撤销。</p><button class="primary">确认恢复</button>',()=>{closePanel();selection=[];commit(w=>{delete w.out;delete w.ranges})})
}
function cellPos(c){return [Number(c.parentElement.dataset.row),c.cellIndex-2]}
bodyRows.onclick=e=>{
 const c=e.target.closest('td')
 if(!c||c.cellIndex<1||e.target.tagName==='INPUT')return
 const [i,j]=cellPos(c)
 if(j<0||j>=series.length||value(i,j)==null||value(i,series[j].x)==null||raw){clearPoint();return}
 if(e.ctrlKey||e.metaKey){
  const id=idOf(i,j);selection=selection.includes(id)?selection.filter(v=>v!==id):[...selection,id];showSelection()
 }else pick(i,j)
}
function editCell(c,first){
 if(!c||c.cellIndex<1||raw||c.querySelector('input'))return
 const [i,j]=cellPos(c),box=document.createElement('input'),old=c.textContent
 box.value=first??String(value(i,j)??'')
 c.replaceChildren(box);box.focus();if(first==null)box.select()
 function finishCell(cancel){
  if(!box.isConnected)return
  const text=box.value.trim(),v=Number(text)
  box.onblur=null;c.textContent=old
  if(!cancel&&text!==old){
   if(!valid(text)){notify('请输入有限数值，原值已保留');return}
   commit(w=>writeCell(w,i,j,v))
  }
 }
 box.onblur=()=>finishCell(false)
 box.onkeydown=e=>{
  if(e.isComposing)return
  if(['Enter','Escape','Tab'].includes(e.key)){
   e.preventDefault();e.stopPropagation();finishCell(e.key==='Escape')
   let col=j+2,offset=0
   if(e.key==='Enter')offset=1
   if(e.key==='Tab'){
    col+=e.shiftKey?-1:1
    if(col<1){col=slots+1;offset=-1}else if(col>slots+1){col=1;offset=1}
   }
   const target=filtered?filtered[filtered.indexOf(i)+offset]:i+offset
   const row=target==null?null:goRow(target)
   ;(row?.cells[col]||mounted(i)?.cells[j+2])?.focus()
  }
 }
}
function valid(s){return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)&&Number.isFinite(+s)&&Math.abs(+s)<=1e100}
bodyRows.ondblclick=e=>editCell(e.target.closest('td'))
bodyRows.onkeydown=e=>{
 if(e.target.tagName!=='TD'||e.ctrlKey||e.metaKey||(raw&&!e.key.startsWith('Arrow')))return
 const c=e.target,[i,j]=cellPos(c)
 if(['Enter','F2'].includes(e.key)||/^[0-9+.-]$/.test(e.key)){e.preventDefault();editCell(c,e.key.length===1?e.key:null)}
 if(e.key==='Delete'&&j>=-1){e.preventDefault();commit(w=>{if(w.cells)delete w.cells[idOf(i,j)]})}
 const dirs={ArrowDown:[1,0],ArrowUp:[-1,0],ArrowRight:[0,1],ArrowLeft:[0,-1]}
 if(dirs[e.key]){e.preventDefault();const [di,dj]=dirs[e.key];const target=filtered?filtered[filtered.indexOf(i)+di]:i+di;const col=j+2+dj;if(target!=null&&col>=1&&col<=slots+1)goRow(target)?.cells[col]?.focus()}
}
bodyRows.onpaste=e=>{
 if(raw||e.target.tagName!=='TD')return
 e.preventDefault()
 const [i,j]=cellPos(e.target),block=e.clipboardData.getData('text/plain').replace(/\r/g,'').replace(/\n+$/,'').split('\n').map(r=>r.split('\t').map(s=>s.trim()))
 if(j< -1||onlyOut||i+block.length>values.length||block.some(r=>r.length!==block[0].length||r.length+j>slots||!r.every(valid))){
  notify('未粘贴，请取消筛选，检查数值和表格范围');return
 }
 commit(w=>block.forEach((r,m)=>r.forEach((v,n)=>writeCell(w,i+m,j+n,+v))))
}

function closePanel(){pop.hidden=true;pop.replaceChildren();pop.onsubmit=null}
document.addEventListener('pointerdown',e=>{if(!pop.contains(e.target))closePanel()},true)
pop.onkeydown=e=>{if(e.key==='Escape'){closePanel();e.stopPropagation()}}
function panel(title,anchor,html,submit){
 pop.innerHTML='<div class="row"><b id="popTitle"></b><button type="button" class="close" aria-label="关闭">×</button></div>'+html+'<small class="error"></small>'
 $('popTitle').textContent=title
 pop.querySelector('.close').onclick=closePanel
 pop.hidden=false
 pop.style.left=Math.max(4,Math.min(innerWidth-pop.offsetWidth-8,anchor.x+15+pop.offsetWidth<innerWidth?anchor.x+15:anchor.x-pop.offsetWidth-15))+'px'
 pop.style.top=Math.max(4,Math.min(innerHeight-pop.offsetHeight-8,anchor.y-55))+'px'
 pop.onsubmit=e=>{e.preventDefault();submit()}
}
function error(s){pop.querySelector('.error').textContent=s}
function axesPanel(anchor,k=0){
 let html=''
 for(let i=0;i<2;i++){
  const [lo,hi,n]=axis(i)
  html+='<div class="row"><b>'+['X','Y'][i]+'</b><input aria-label="轴标题" id="title'+i+'"></div><div class="row"><label>最小值<input required id="lo'+i+'" value="'+lo+'"></label><label>最大值<input required id="hi'+i+'" value="'+hi+'"></label><label>等分数<input required id="n'+i+'" type="number" min="1" max="10" value="'+n+'"></label></div>'
 }
 panel('坐标轴',anchor,html+'<div class="row"><button type="button" id="autoAxis">适应数据</button><button type="button" id="defaultAxis">默认范围</button><button class="primary">应用</button></div><small>范围或等分数变化时重新计算刻度。</small>',()=>{
  const axes=[0,1].map(i=>[+$('lo'+i).value,+$('hi'+i).value,+$('n'+i).value])
  for(const [i,[lo,hi,n]] of axes.entries()){
   if(!valid($('lo'+i).value.trim())||!valid($('hi'+i).value.trim())||hi<=lo||hi-lo<1e-100||!Number.isInteger(n)||n<1||n>10)return error('请检查范围，最大值须大于最小值，等分数为 1 到 10。')
   if(!$('title'+i).value.trim())return error('轴标题不能为空')
  }
  commit(w=>axes.forEach((a,i)=>{
   data[12+i].t=$('title'+i).value.trim()
   if(a.join()===axis(i).join())return
   if(a.join()===defaults[i].join())delete w['axis'+i];else w['axis'+i]=a
   for(let j=i;j<12;j+=2){data[j].t=data[j].orig;data[j].x=initial[j].x;data[j].y=initial[j].y}
  }))
  closePanel()
 })
 for(let i=0;i<2;i++)$('title'+i).value=data[12+i].t
 $('lo'+k).focus();$('lo'+k).select()
 $('defaultAxis').onclick=()=>defaults.forEach(([l,h,n],i)=>{$('lo'+i).value=l;$('hi'+i).value=h;$('n'+i).value=n})
 $('autoAxis').onclick=()=>{
  const low=[Infinity,Infinity],high=[-Infinity,-Infinity]
  for(let j=0;j<series.length;j++)if(!isHidden(j)){
   for(let r=0;r<values.length;r++)if(!cache[j].removed[r]){
    for(let k=0;k<2;k++){
     const v=value(r,k?j:series[j].x)
     low[k]=Math.min(low[k],v);high[k]=Math.max(high[k],v)
    }
   }
  }
  if(!Number.isFinite(low[0]))return error('没有可用的数据点')
  for(let i=0;i<2;i++){
   const l=low[i],h=high[i],pad=(h-l||1)*.05
   $('lo'+i).value=fmt(l-pad);$('hi'+i).value=fmt(h+pad)
  }
 }
}
$('axes').onclick=e=>axesPanel(e.currentTarget.getBoundingClientRect())
function exclusionPanel(ids,anchor){
 const count=ids.filter(out).length
 panel('选中 '+ids.length+' 点 · 已排除 '+count,anchor,'<input id="reason" maxlength="300" placeholder="填写排除原因"><div class="row"><button class="primary" '+(count===ids.length?'disabled':'')+'>排除未排除点</button><button type="button" id="bring" '+(!count?'disabled':'')+'>恢复已排除点</button></div>',()=>{
  if(!$('reason').value.trim())return error('请填写排除原因')
  exclude(ids,true,$('reason').value)
 })
 $('bring').onclick=()=>exclude(ids,false,'')
 $('reason').focus()
}
function linePanel(p,anchor){
 const {i,j,id}=p,a=curve(j),removed=out(id)
 pick(i,j)
 panel(a.t+' · 第 '+(i+1)+' 行',anchor,`
 <div class="row"><label>X<input id="px" required></label><label>Y<input id="py" required></label></div>
 <div class="row"><button type="button" id="omit"></button><button type="button" id="findRow">定位工作表</button><button type="button" id="solo">只看此线</button></div>
 <small id="why"></small><hr style="margin:8px 0">
 <div class="row"><label>颜色<input type="color" id="lc"></label><label>线宽<input type="number" id="lw" min=".2" max="16" step=".1" required></label><label>点半径<input type="number" id="lr" min="1" max="12" step=".5" required></label></div>
 <div class="row"><select id="lm"><option value="line">实线</option><option value="dash">虚线</option><option value="points">散点</option></select><label><input type="checkbox" id="dots">显示点</label></div>
 <div class="row"><label><input type="checkbox" id="bridge">跨排除点连线</label><button class="primary">应用修改</button></div>`,()=>{
  const x=$('px').value.trim(),y=$('py').value.trim()
  if(!valid(x)||!valid(y))return error('请输入有效的 X 和 Y 数值')
  if(raw&&(+x!==value(i,series[j].x)||+y!==value(i,j)))return error('请先返回工作表再改值')
  commit(w=>{
   writeCell(w,i,series[j].x,+x);writeCell(w,i,j,+y)
   Object.assign(a,{lineColor:$('lc').value,width:+$('lw').value,radius:+$('lr').value,mode:$('lm').value,dots:$('dots').checked,bridge:$('bridge').checked})
  })
  closePanel()
 })
 $('px').parentElement.firstChild.textContent='X'+(series.filter(s=>s.x===series[j].x).length>1?'（多线共用）':'');$('px').value=value(i,series[j].x);$('py').value=value(i,j)
 $('lc').value=a.lineColor||colors[j];$('lw').value=a.width||3;$('lr').value=a.radius||3;$('lm').value=a.mode||'line'
 $('dots').checked=!!a.dots;$('bridge').checked=!!a.bridge
 $('px').readOnly=$('py').readOnly=raw
 $('omit').textContent=removed?'恢复点':'排除点'
 $('why').textContent=removed?'已排除 · '+reasonFor(id):''
 $('omit').onclick=()=>removed?exclude([id],false,''):exclusionPanel([id],anchor)
 $('findRow').onclick=()=>{closePanel();onlyOut=raw=false;renderSheet();$('locate').click()}
 $('solo').textContent=soloIndex===j?'退出单看':'只看这条线';$('solo').onclick=()=>singleLine(j)
}
function localPoint(e){return new DOMPoint(e.clientX,e.clientY).matrixTransform(chart.getScreenCTM().inverse())}
function graphDown(e){
 if(e.button!==0)return true
 const meta=e.target.dataset,pt=localPoint(e),anchor={x:e.clientX,y:e.clientY}
 if(meta.box!=null){
  chart.setPointerCapture(e.pointerId)
  rectDrag={pt,shape:svgNode('rect',{fill:'#225b9c20',stroke:'#225b9c','stroke-dasharray':'4 3'})}
  return true
 }
 if(meta.axis!=null){axesPanel(anchor,+meta.axis);return true}
 if(meta.point==null&&meta.series==null)return false
 const j=meta.point?+meta.point.split(',')[1]:+meta.series

 const p=meta.point?cache[j].point(+meta.point.split(',')[0]):cache[j].nearest(pt)
 if(!p)return true
 if(e.ctrlKey||e.metaKey){selection=selection.includes(p.id)?selection.filter(id=>id!==p.id):[...selection,p.id];showSelection();return true}
 if(moveY&&!out(p.id)){
  pick(p.i,j);chart.setPointerCapture(e.pointerId);yDrag={p,anchor,ghost:svgNode('circle',{cx:p.x,cy:p.y,r:6,fill:'#225b9c','pointer-events':'none'})}
 }else if(e.shiftKey)pick(p.i,j);else linePanel(p,anchor)
 return true
}
function setMode(on){
 moveY=false;$('moveY').classList.remove('active');boxing=on;rectDrag=null;$('box').classList.toggle('active',on);$('box').querySelector('span').textContent=on?'退出':'框选'
 renderWork()
}
$('box').onclick=()=>setMode(!boxing)
function bounds(e){
 const a=rectDrag.pt,b=localPoint(e)
 return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)}
}
chart.addEventListener('pointermove',e=>{
 if(yDrag){
  if(Math.abs(e.clientY-yDrag.anchor.y)<3&&!yDrag.moved)return
  const y=Math.max(65,Math.min(400,localPoint(e).y)),[lo,hi]=axis(1)
  yDrag.moved=true;yDrag.v=lo+(400-y)/335*(hi-lo)
  yDrag.ghost.setAttribute('cy',y);notify('工作值 Y = '+yDrag.v+' · 松开应用，Esc 取消')
  return
 }
 if(rectDrag)for(const [k,v] of Object.entries(bounds(e)))rectDrag.shape.setAttribute(k,v)
})
chart.addEventListener('pointerup',e=>{
 if(yDrag){
  const {p,v,moved,anchor}=yDrag
  cancelMove()
  if(moved)commit(w=>writeCell(w,p.i,p.j,v));else linePanel(p,anchor)
  return
 }
 if(!rectDrag)return
 const {x,y,width,height}=bounds(e)
 selection=[]
 for(let j=0;j<series.length;j++)if(!isHidden(j)){
  const g=cache[j]
  for(let i=0;i<values.length;i++)if(g.x[i]>=Math.max(104,x)&&g.x[i]<=Math.min(742,x+width)&&g.y[i]>=Math.max(65,y)&&g.y[i]<=Math.min(400,y+height))selection.push(idOf(i,j))
 }
 setMode(false)
 if(selection.length)exclusionPanel(selection,{x:e.clientX,y:e.clientY});else notify('框内没有数据点')
})
chart.addEventListener('pointercancel',()=>{cancelMove();if(rectDrag)setMode(false)})
function cancelMove(){if(yDrag){yDrag.ghost.remove();yDrag=null;notify('拖动已结束')}}
$('moveY').onclick=()=>{
 const on=!moveY;setMode(false);moveY=on
 if(on){raw=false;renderSheet()}
 $('moveY').classList.toggle('active',on)
 notify(on?'拖动曲线上的点修改 Y 值 · Esc 退出':'拖点已关闭')
}
startWorkspace()

chart.addEventListener('pointermove',e=>{
 const {x,y}=localPoint(e)
 const coord=(k,t)=>{const [lo,hi]=axis(k);return String(+((hi-lo)*t+lo).toPrecision(6))}
 $('cursorInfo').textContent=x>=104&&x<=742&&y>=65&&y<=400?'X  '+coord(0,(x-104)/638)+'     Y  '+coord(1,(400-y)/335):''
})
chart.addEventListener('pointerleave',()=>{$('cursorInfo').textContent=''})
