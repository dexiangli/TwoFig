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
function reasonAt(i,j,items=data){
 const ranges=items.work?.ranges?.[j]
 if(!ranges)return items.work?.out?.[i+','+j]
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
function fitRanges(defaults,data,series){
  let fitted=defaults.map(r=>[...r])
  for(const [id,v] of Object.entries(data.work.cells)){
   const col=+id.split(',')[1],a=col<0||col>=series.length?0:1
   const r=fitted[a]
   r[0]=Math.min(v,r[0]);r[1]=Math.max(v,r[1])
  }
  fitted=fitted.map((r,i)=>r[0]===defaults[i][0]&&r[1]===defaults[i][1]?r:limits(r[0],r[1]))
  return fitted
}
let fitStamp='',fitted
function axis(k){
 if(data.work?.['axis'+k])return data.work['axis'+k]
 if(!source||!data.work?.cells)return defaults[k]
 const stamp=sourceRevision+'-'+workRevision
 if(stamp!==fitStamp){
  fitted=fitRanges(defaults,data,series)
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
 return cache[j]=buildGeometry(j,a,data,series,values.length,original,axis,stamp)
}
function buildGeometry(j,a,data,series,n,original,axis,stamp,visible=!isHidden(j)){
 const [xl,xh]=axis(0),[yl,yh]=axis(1)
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
  x[i]=136+624*(data.work?.reverseX?(xh-u)/(xh-xl):(u-xl)/(xh-xl));y[i]=381-360*((v-yl)/(yh-yl))
  if(i&&x[i]<x[i-1])ordered=false
  if(data.work?.ranges?.[j]?reasonAt(i,j,data):exclusions?.[i+','+j]){removed[i]=1;flush();if(!large||i===0||removed[i-1]!==1||Math.abs(x[i]-x[indices.at(-1)])>=3)indices.push(i);continue}
  if(!large){indices.push(i);continue}
  const column=Math.max(134,Math.min(762,Math.floor(x[i])))
  if(first<0||column!==bucket){flush();first=min=max=i;bucket=column}
  if(y[i]<y[min])min=i
  if(y[i]>y[max])max=i
  last=i
 }
 flush()
 function point(i){
  return {i,j,id:idOf(i,j),x:x[i],y:y[i],visible:visible&&x[i]>=135.9999&&x[i]<=760.0001&&y[i]>=20.9999&&y[i]<=381.0001}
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
    if(removed[i]||x[i]<136||x[i]>760||y[i]<21||y[i]>381)continue
    const d=dx+(y[i]-pt.y)**2
    if(d<best){best=d;index=i}
   }
  }
  scan(start,1);if(ordered)scan(start-1,-1)
  return index<0?null:point(index)
 }
 return {stamp,x,y,removed,point,trace,nearest,singles,singleSet:new Set(singles),d:trace(false),sample:indices.map(point)}
}
function renderWork(){
 tools.replaceChildren()
 drawPlot($,data,initial,series,colors,source,axis,geometry,isHidden,true)
 for(const [k,d] of ['M136 381H760','M136 21V381'].entries())svgNode('path',{d,fill:'none',stroke:'transparent','stroke-width':12,'data-axis':k})
 if(values.length<=2000)for(const el of [...tools.querySelectorAll('[data-point]')])tools.append(el)
 if(boxing)svgNode('rect',{x:136,y:21,width:624,height:360,fill:'transparent',cursor:'crosshair','data-box':1})
 renderSheet();showSelection()
}

// Mark the occupied cells of the visible paths. This mask never enters the SVG.
function arrangeKeys(labels,items,initial,series,visible,lines,symbols){
 if(!visible.length||!labels.children[15]||items.work?.hideLegend)return
 const free=[],fixed=[]
 for(const j of visible){
  const i=15+j,a=items[i],el=labels.children[i]
  if(!el)return
  const entry={j,a,el,width:el.getComputedTextLength(),height:a.s*1.16}
  if(a.x!==initial[i].x||a.y!==initial[i].y)fixed.push(entry)
  else free.push(entry)
 }
 if(!free.length)return
 const canvas=document.createElement('canvas')
 canvas.width=208;canvas.height=120
 const ctx=canvas.getContext('2d',{willReadFrequently:true})
 ctx.scale(1/3,1/3);ctx.translate(-136,-21)
 for(const j of visible){
  const path=lines.children[7+2*j]
  ctx.lineWidth=(items[15+j].width||4.7)+14
  if(path.getAttribute('d'))ctx.stroke(new Path2D(path.getAttribute('d')))
 }
 for(const dot of symbols.querySelectorAll('g circle')){
  const r=+dot.getAttribute('r')+6
  ctx.fillRect(+dot.getAttribute('cx')-r,+dot.getAttribute('cy')-r,2*r,2*r)
 }
 for(const {a,width,height} of fixed)ctx.fillRect(a.x-width/2-43,a.y-height/2-5,width+50,height+10)
 for(let i=14;i<items.length;i++){
  if(i>=15&&i<15+series.length)continue
  const el=labels.children[i]
  if(!el||el.hasAttribute('display'))continue
  const b=el.getBBox()
  ctx.fillRect(b.x-6,b.y-6,b.width+12,b.height+12)
 }
 const pixels=ctx.getImageData(0,0,208,120).data
 const sum=new Uint32Array(209*121)
 for(let y=0;y<120;y++){
  let row=0
  for(let x=0;x<208;x++){
   if(pixels[4*(y*208+x)+3])row++
   sum[(y+1)*209+x+1]=sum[y*209+x+1]+row
  }
 }
 function occupied(x,y,w,h){
  const l=Math.floor((x-136)/3),r=Math.ceil((x+w-136)/3)
  const t=Math.floor((y-21)/3)*209,b=Math.ceil((y+h-21)/3)*209
  return sum[b+r]-sum[t+r]-sum[b+l]+sum[t+l]
 }
 const rows=[]
 let row
 for(const item of free){
  const width=item.width+34
  if(!row||row.w+20+width>607){
   row={w:0,h:0,items:[]};rows.push(row)
  }
  item.dx=row.w+(row.w?20:0)+34+item.width/2
  row.w=item.dx+item.width/2;row.h=Math.max(row.h,item.height);row.items.push(item)
 }
 const width=Math.max(...rows.map(r=>r.w)),height=rows.reduce((v,r)=>v+r.h,0)
 let best=Infinity,at
 if(width<=608&&height<=344){
  const test=(x,y)=>{
   const score=occupied(x,y,width,height)
   if(score<best){best=score;at={x,y}}
  }
  const right=752-width,bottom=373-height
  for(const y of [30,bottom])for(const x of [448-width/2,145,right]){
   if(y+height<=374&&x+width<=753)test(x,y)
  }
  for(let y=29;best&&y<=bottom;y+=7)for(let x=144;best&&x<=right;x+=9)test(x,y)
 }
 // Dense plots get a narrow legend above the frame rather than covering data.
 let scale=1
 if(best&&rows.length===1&&width<=700){
  scale=Math.min(1,23/height,598/width)
  at={x:448-width*scale/2,y:5-height*scale/2}
 }
 if(!at)return
 let top=at.y
 for(const row of rows){
  for(const {a,el,j,dx,width:w} of row.items){
   const x=at.x+(dx+(width-row.w)/2)*scale,y=top+row.h*scale/2
   el.setAttribute('x',x);el.setAttribute('y',y)
   el.setAttribute('transform','rotate('+a.r+' '+x+' '+y+')')
   el.setAttribute('font-size',a.s*scale)
   const left=x-(w/2+34)*scale
   lines.children[8+2*j].setAttribute('d','M'+left+' '+y+'h'+21*scale)
   const dot=symbols.querySelector('[data-key="'+j+'"]')
   if(dot){dot.setAttribute('cx',left+10.5*scale);dot.setAttribute('cy',y);dot.setAttribute('r',(a.radius||10)*scale)}
  }
  top+=row.h*scale
 }
}
function drawPlot($,data,initial,series,colors,source,axis,geometry,isHidden,interactive){
 $('symbols').replaceChildren()
 const curve=j=>data[legendStart+j]
 const lineNodes=$('lines').children
 lineNodes[0].setAttribute('d','M136 21V381H760V21Z')
 lineNodes[0].setAttribute('stroke-width',2.4)
 lineNodes[0].setAttribute('stroke','#334C5B')
 for(let i=0;i<6;i++)lineNodes[i+1].setAttribute('d','')
 for(let k=0;k<2;k++){
  const [lo,hi,n]=axis(k)
  for(let i=0;i<=Math.max(5,n);i++){
   const a=data[i*2+k],x=k?127:136+624*i/n,y=k?381-360*i/n:404
   const label=i<=5?$('labels').children[i*2+k]:svgNode('text',{x,y,fill:data[k].c,'font-size':data[k].s,'font-weight':data[k].b?700:400,'text-anchor':k?'end':'middle','dominant-baseline':'central','data-axis':k},$('labels'))
   if(i>n){label.setAttribute('display','none');continue}
   if(source||data.work?.['axis'+k]||!k&&data.work?.reverseX){
    const tx=x+(i<=5?a.x-initial[i*2+k].x:0),ty=y+(i<=5?a.y-initial[i*2+k].y:0)
    label.setAttribute('x',tx);label.setAttribute('y',ty)
    label.textContent=i<=5&&a.t!==a.orig?a.t:fmt(k===0&&data.work?.reverseX?hi-(hi-lo)*i/n:lo+(hi-lo)*i/n)
   }
  }
 }
 // Ticks extend outside the plot; only the actual curves and markers are clipped.
 $('symbols').removeAttribute('clip-path')
 const visible=[]
 const markers=svgNode('g',{'clip-path':'url(#plotClip)'},$('symbols'))
 for(let j=0;j<series.length;j++){
  const a=curve(j),color=a.lineColor||colors[j],line=$('lines').querySelector('[data-line="'+j+'"]')
  const g=geometry(j),d=g.d
  const legend=$('labels').children[legendStart+j]
  const left=a.x-(legend?.getComputedTextLength()||0)/2-34
  line.nextElementSibling.setAttribute('d','M'+left+' '+a.y+'h21')
  if(interactive)coords[j]=g.sample
  if(!isHidden(j)&&!a.dots&&a.mode!=='points')for(const i of g.singles){
   svgNode('circle',{cx:g.x[i],cy:g.y[i],r:a.radius||10,fill:color,'data-single':j},markers)
  }
  if(!isHidden(j)&&(a.dots||a.mode==='points'))for(const pt of g.sample){
   if(pt.x>=136&&pt.x<=760&&pt.y>=21&&pt.y<=381&&!g.removed[pt.i])svgNode('circle',{cx:pt.x,cy:pt.y,r:a.radius||10,fill:color,'data-dot':j},markers)
  }
  line.setAttribute('clip-path','url(#plotClip)')
  line.setAttribute('d',a.mode==='points'?'':d)
  for(const p of [line,line.nextElementSibling]){
   p.setAttribute('stroke',color)
   if(isHidden(j)||p!==line&&data.work?.hideLegend)p.setAttribute('display','none');else p.removeAttribute('display')
   p.setAttribute('stroke-width',a.width||4.7)
   p.setAttribute('stroke-dasharray',a.mode==='dash'?'9 6':'none')
  }
  if(!isHidden(j)){
   visible.push(j)
   if(!data.work?.hideLegend&&(a.mode==='points'||a.dots)){
    for(const offset of [10.5])svgNode('circle',{'data-key':j,cx:left+offset,cy:a.y,r:a.radius||10,fill:color},$('symbols'))
   }
   line.nextElementSibling.setAttribute('opacity',a.mode==='points'?0:1)
   if(!interactive)continue
   svgNode('path',{d,stroke:'transparent',fill:'none','stroke-width':13,'clip-path':'url(#plotClip)','data-series':j})
   let lastMark=-Infinity
   for(const pt of coords[j])if(pt.x>=136&&pt.x<=760&&pt.y>=21&&pt.y<=381&&(values.length<=2000||g.removed[pt.i]||g.singles.length&&g.singleSet.has(pt.i))){
    const removed=out(pt.id)
    if(removed&&values.length>2000){if(Math.abs(pt.x-lastMark)<3)continue;lastMark=pt.x}
    svgNode('circle',{cx:pt.x,cy:pt.y,r:removed?4.5:4,fill:removed?'white':'transparent',stroke:removed?'#bc4141':'none','stroke-width':2,'data-point':pt.id})
   }
  }
 }
 arrangeKeys($('labels'),data,initial,series,visible,$('lines'),$('symbols'))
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
 html+='<label><input id="reverseX" type="checkbox"> X 轴从大到小</label>'
 panel('坐标轴',anchor,html+'<div class="row"><button type="button" id="autoAxis">适应数据</button><button type="button" id="defaultAxis">默认范围</button><button class="primary">应用</button></div><small>范围或等分数变化时重新计算刻度。</small>',()=>{
  const axes=[0,1].map(i=>[+$('lo'+i).value,+$('hi'+i).value,+$('n'+i).value])
  for(const [i,[lo,hi,n]] of axes.entries()){
   if(!valid($('lo'+i).value.trim())||!valid($('hi'+i).value.trim())||hi<=lo||hi-lo<1e-100||!Number.isInteger(n)||n<1||n>10)return error('请检查范围，最大值须大于最小值，等分数为 1 到 10。')
   if(!$('title'+i).value.trim())return error('轴标题不能为空')
  }
  commit(w=>{
   const flip=!!w.reverseX!==$('reverseX').checked
   if($('reverseX').checked)w.reverseX=true;else delete w.reverseX
   axes.forEach((a,i)=>{
   data[12+i].t=$('title'+i).value.trim()
   if(a.join()===axis(i).join()&&!(flip&&!i))return
   if(a.join()===defaults[i].join())delete w['axis'+i];else w['axis'+i]=a
   for(let j=i;j<12;j+=2){data[j].t=data[j].orig;data[j].x=initial[j].x;data[j].y=initial[j].y}
   })
  })
  closePanel()
 })
 $('reverseX').checked=!!data.work?.reverseX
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
 $('lc').value=a.lineColor||colors[j];$('lw').value=a.width||4.7;$('lr').value=a.radius||10;$('lm').value=a.mode||'line'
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
  const y=Math.max(21,Math.min(381,localPoint(e).y)),[lo,hi]=axis(1)
  yDrag.moved=true;yDrag.v=lo+(381-y)/360*(hi-lo)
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
  for(let i=0;i<values.length;i++)if(g.x[i]>=Math.max(136,x)&&g.x[i]<=Math.min(760,x+width)&&g.y[i]>=Math.max(21,y)&&g.y[i]<=Math.min(381,y+height))selection.push(idOf(i,j))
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
 $('cursorInfo').textContent=x>=136&&x<=760&&y>=21&&y<=381?'X  '+coord(0,data.work?.reverseX?(760-x)/624:(x-136)/624)+'     Y  '+coord(1,(381-y)/360):''
})
chart.addEventListener('pointerleave',()=>{$('cursorInfo').textContent=''})

// A board refers to figures, never to a second set of plotted data.
{
 $('houseStyle').onclick=()=>{
  finish()
  commit(w=>{
   data.forEach((a,i)=>{
    a.b=true;a.s=i<12?35:i<14?40:32;a.c='#000000'
    if(i>=15&&i<15+series.length){
     a.lineColor=defaultColor(i-15);a.width=4.7;a.radius=10
    }
   })
   layoutLegend(data,series.length)
   for(let j=0;j<series.length;j++){const i=15+j;data[i].x=initial[i].x;data[i].y=initial[i].y}
   delete w.hideTitle
   sel=-1
  })
 }
 for(const [id,field] of [['legendVisible','hideLegend'],['titleVisible','hideTitle']]){
  $(id).onchange=()=>commit(w=>{if(field==='hideTitle'){w.hideTitle=!$(id).checked;if(!w.hideTitle&&!data[14].t)data[14].t=figTitle}else if($(id).checked)delete w[field];else w[field]=true;sel=-1})
 }
 const dlg=$('publish'),page=$('pubPage'),status=$('pubStatus'),list=$('pubList'),sourceList=$('pubSource')
 const fields={pubName:'name',pubNote:'note',pubWidth:'width',pubCols:'cols',pubGX:'gx',pubGY:'gy',pubNumber:'number'}
 let layout,index=0,history=[],dirty=false,serial=0,ready=false,lastId='',dragging=null
 const cache=new Map(),images=new Map()
 const find=id=>book.figs.find(f=>f.id===id)
 const panel=id=>({id,focus:id===book.current?soloIndex:null})
 const itemName=p=>p.photo?p.name:p.blank?'空位':find(p.id)?titleOf(find(p.id)):'原图缺失'
 const error=e=>status.textContent=e.message==='STALE_REVISION'?'其他窗口修改了项目，请先核对版本。':e.message
 const keyFor=p=>JSON.stringify([p.id,p.focus,p.photo])
 const hint='拖动面板交换位置，双击打开原图。可粘贴照片。'
 function select(i){
  index=Math.max(0,Math.min(i,layout.items.length-1))
  const p=layout.items[index]
  $('pubPanel').hidden=!p
  if(!p)return
  $('pubSelected').textContent=(index+1)+' / '+layout.items.length+'　'+itemName(p)+(p.focus!=null?' · 单看':'')
  $('pubEdit').disabled=p.id==null||!!find(p.id)?.bin
  $('pubPrev').disabled=!index;$('pubNext').disabled=index===layout.items.length-1
  page.querySelectorAll('[data-slot]').forEach(el=>el.classList.toggle('chosen',+el.dataset.slot===index))
 }
 function options(){
  list.replaceChildren(new Option('＋ 新建拼图',''))
  for(const b of book.boards||[])if(!b.bin)list.add(new Option(b.name,b.uid))
  list.value=layout.uid
 }
 function sync(){
  for(const [id,k] of Object.entries(fields))$(id).value=layout[k]
  $('pubUndo').disabled=!history.length
  $('pubSave').textContent=dirty?'保存拼图 *':'保存拼图'
 }
 function load(id){
  const saved=book.boards?.find(b=>!b.bin&&b.uid===id)
  layout=saved?structuredClone(saved):{folder:find(book.current)?.folder??Math.max(0,book.folders.findIndex((_,i)=>!inBin(i))),uid:'',name:'拼图 '+((book.boards?.length||0)+1),width:180,cols:0,gx:2,gy:2,number:'a',note:'',items:book.current===null?[]:[panel(book.current)]}
  lastId=layout.uid;index=0;history=[];dirty=false;cache.clear();images.clear()
  options();sync();render()
 }
 function editLayout(fn){
  history.push([structuredClone(layout),index]);if(history.length>30)history.shift()
  fn();dirty=true;sync();render()
 }
 function add(p){
  if(layout.items.length>=26){status.textContent='一张拼图最多放 26 个面板';return}
  editLayout(()=>{layout.items.push(p);index=layout.items.length-1})
 }
 function swap(i){
  if(i<0||i>=layout.items.length||i===index)return
  editLayout(()=>{const a=layout.items;[a[i],a[index]]=[a[index],a[i]];index=i})
 }
 // Render inactive figures in detached groups through the same plot renderer.
 async function plot(p){
  const f=find(p.id)
  if(!f)throw Error('找不到原图，请替换此面板')
  const k=baseKey+f.id,plan=await prepareFigure(f),src=plan.source,n=src?.columns[0].data.length??demoRows.length
  const record=await stateStore.load(k,read(k)||'{}',f.model)
  if(k===key&&record.rev!==stateStore.rev)throw Error('当前图已在其他页面更改，请重新载入工作台')
  if(k===key&&p.focus===soloIndex)return cleanVector(chart,true)
  const items=readFigure(k,plan.labels,n,record.delta),links=plan.links
  if(p.focus!=null&&!links[p.focus])throw Error('单看曲线已失效，请替换此面板')
  const ranges=src&&items.work?.cells?fitRanges(plan.ranges,items,links):plan.ranges
  const extent=i=>items.work?.['axis'+i]||ranges[i]
  const original=(i,j)=>src?src.columns[j+1].data[i]:j<0?i:demoRows[i][j]
  const hidden=j=>p.focus==null?!!items[15+j].hidden:p.focus!==j
  const svg=chart.cloneNode(false);svg.removeAttribute('id')
  svg.append(chart.firstElementChild.cloneNode(true),chart.querySelector('defs').cloneNode(true))
  const groups={}
  for(const id of ['lines','symbols','labels'])groups[id]=svgNode('g',{id},svg)
  const c=[]
  for(let j=0;j<7;j++)svgNode('path',{fill:'none'},groups.lines)
  links.forEach((_,j)=>{
   c.push(defaultColor(j))
   svgNode('path',{'data-line':j,fill:'none'},groups.lines)
   svgNode('path',{fill:'none'},groups.lines)
  })
  drawLabels(groups.labels,items,links,-1,hidden)
  const measure=document.createElement('div')
  measure.style.cssText='position:fixed;left:-2000px;top:0;width:800px;visibility:hidden'
  document.body.append(measure);measure.append(svg)
  try{
  drawPlot(id=>groups[id],items,plan.labels,links,c,src,extent,j=>buildGeometry(j,items[15+j],items,links,n,original,extent,null,!hidden(j)),hidden,false)
  return cleanVector(svg,true)
  }finally{measure.remove()}
 }
 async function photo(p){
  const bytes=images.get(p.photo)||await bytesFor(p.photo)
  if(!bytes||await digest(bytes)!==p.photo||!['image/jpeg','image/png','image/webp'].includes(p.type))throw Error('照片缺失或校验失败')
  const reader=new FileReader()
  const url=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('照片读取失败'));reader.readAsDataURL(new Blob([bytes],{type:p.type}))})
  const img=new Image();img.src=url;await img.decode()
  return url
 }
// Expand the plot area in short final rows. Fonts, points and stroke widths stay constant.
 function widen(svg,extra){
  if(extra<=0)return
  const offset=x=>(x-136)*extra/624
  svg.querySelector('rect').setAttribute('width',800+extra)
  svg.querySelector('clipPath rect').setAttribute('width',624+extra)
  const paths=svg.querySelector('#lines').children
  paths[0].setAttribute('d','M136 21V381H'+(760+extra)+'V21Z')
  for(const el of [...paths].slice(1)){
   if(el.hasAttribute('clip-path')){
    el.setAttribute('d',el.getAttribute('d').replace(/([ML])([-+\d.eE]+)/g,(_,cmd,x)=>cmd+(+x+offset(+x))))
   }else el.setAttribute('transform','translate('+extra/2+' 0)')
  }
  for(const el of svg.querySelectorAll('#symbols circle')){
   const x=+el.getAttribute('cx')
   el.setAttribute('cx',x+(el.closest('[clip-path]')?offset(x):extra/2))
  }
  for(const el of svg.querySelectorAll('text')){
   const i=el.dataset.i==null?-1:+el.dataset.i,x=+el.getAttribute('x')
   if(i===13||i>=0&&i<12&&i%2||el.dataset.axis==='1')continue
   const shift=i>=12&&i<=14||el.dataset.legend?extra/2:offset(x)
   el.setAttribute('transform','translate('+shift+' 0) '+(el.getAttribute('transform')||''))
  }
 }
 function label(i){
  const format=layout.number
  if(format==='无')return ''
  const letter=String.fromCharCode((format.includes('A')?65:97)+i)
  return format.includes('(')?'('+letter+')':letter
 }
 function output(on){
  ready=on
  for(const id of ['pubSvg','pubPrint','pubCopy'])$(id).disabled=!on
 }
 async function render(){
  const token=++serial,{items,width,gx,gy}=layout,n=items.length
  const cols=Math.min(n||1,layout.cols||(n<=4?2:n<=9?3:4))
  const base=(width-gx*(cols-1))/cols,h=base*5/8,rows=Math.ceil(n/cols),height=rows*(h+gy)-gy
  output(false);page.replaceChildren();select(index)
  $('pubDims').textContent=n?width+' × '+(+height.toFixed(2))+' mm · '+cols+' × '+rows:''
  if(!n||base<25){status.textContent=n?'每格宽度不足 25 mm，请减少列数或间距':'选择项目图并点击添加';return}
  status.textContent='正在排版…'
  const svg=document.createElementNS(ns,'svg')
  for(const [k,v] of Object.entries({viewBox:'0 0 '+width+' '+height,width:width+'mm',height:height+'mm'}))svg.setAttribute(k,v)
  svgNode('rect',{width,height,fill:'white'},svg)
  const used=new Set(items.map(keyFor))
  for(const k of cache.keys())if(!used.has(k))cache.delete(k)
  try{
   for(const [i,p] of items.entries()){
    const left=n-Math.floor(i/cols)*cols
    const count=layout.cols||left>=cols?cols:left
    const w=(width-gx*(count-1))/count
    const x=i%cols*(w+gx),y=Math.floor(i/cols)*(h+gy)
    const g=svgNode('g',{transform:'translate('+x+' '+y+')','data-slot':i},svg)
    svgNode('rect',{width:w,height:h,fill:'white'},g)
    if(!p.blank){
     const id=keyFor(p)
     if(!cache.has(id)){
      const value=await (p.photo?photo(p):plot(p))
      if(token!==serial)return
      cache.set(id,value)
     }
     if(p.photo)svgNode('image',{href:cache.get(id),width:w,height:h,preserveAspectRatio:'xMidYMid meet'},g)
     else{
      const panel=cache.get(id).cloneNode(true)
      widen(panel,800*(w/base-1))
      panel.querySelectorAll('*').forEach(el=>{for(const attr of [...el.attributes])if(attr.name.startsWith('data-'))el.removeAttribute(attr.name)})
      panel.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'))
      panel.querySelector('clipPath').id='boardClip'+i
      panel.querySelectorAll('[clip-path]').forEach(el=>el.setAttribute('clip-path','url(#boardClip'+i+')'))
      const inner=svgNode('g',{transform:'scale('+base/800+') translate(0 10)','font-family':panel.getAttribute('font-family')},g)
      inner.append(...panel.childNodes)
     }
    }
    const tag=label(i)
    if(tag)svgNode('text',{x:base*.011,y:base*.055,'font-size':base*.058,'font-family':'Arial','font-weight':700,fill:'#000000'},g).textContent=tag
    svgNode('rect',{width:w,height:h,fill:'transparent',class:'slotBorder'},g)
   }
   page.style.aspectRatio=width+'/'+height
   page.style.maxWidth='calc((90dvh - 112px) * '+width/height+')'
   page.append(svg);select(index);output(true)
   status.textContent=items.some(p=>p.blank)?'空位将保留在成图中。'+hint:hint
  }catch(e){if(token===serial)error(e)}
 }
 function vector(){
  if(!ready)throw Error('请等待预览')
  const svg=page.firstElementChild.cloneNode(true)
  svg.querySelectorAll('.slotBorder').forEach(el=>el.remove())
  svg.querySelectorAll('[data-slot]').forEach(el=>{el.removeAttribute('class');el.removeAttribute('data-slot')})
  return svg
 }
 function exportText(){return new XMLSerializer().serializeToString(vector())}
 $('pubCopy').onclick=async()=>{
  try{
   const type='image/svg+xml'
   await navigator.clipboard.write([new ClipboardItem({[type]:new Blob([exportText()],{type})})])
   status.textContent='已复制整张拼图，可粘贴到 PPT'
  }catch{status.textContent='无法访问矢量剪贴板，可导出 SVG 后插入 PPT'}
 }
 $('pubSvg').onclick=()=>{
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([exportText()],{type:'image/svg+xml'}))
  link.download=(layout.name||'TwoFig')+'.svg';link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
 }
 $('pubPrint').onclick=()=>{
  const svg=vector(),style=document.createElement('style'),host=document.createElement('div')
  style.textContent='@page{size:'+svg.getAttribute('width')+' '+svg.getAttribute('height')+';margin:0}'
  host.id='printBoard';host.append(svg);document.body.append(host,style)
  try{window.print()}finally{style.remove();host.remove()}
 }
 function allowDiscard(){return !dirty||confirm('拼图还有未保存的调整。放弃这些调整？')}
 dlg.oncancel=e=>{if(!allowDiscard())e.preventDefault()}
 dlg.onclose=()=>{serial++;page.replaceChildren();cache.clear();images.clear();dirty=false}
 $('pubClose').onclick=()=>{if(allowDiscard())dlg.close()}
 $('boardBtn').onclick=async id=>{
  finish()
  if(!await stateStore.drain()||unsaved.size||stateStore.dirty||missingSource&&book.current!==null)return notify('请先保存或重新载入当前图')
  sourceList.replaceChildren()
  for(const f of book.figs)if(!f.bin)sourceList.add(new Option(book.folders[f.folder]+' / '+titleOf(f),f.id))
  sourceList.value=book.current??''
  $('pubAdd').disabled=$('pubSwap').disabled=!sourceList.options.length
  dlg.showModal();load(typeof id==='string'?id:lastId||book.lastBoard)
 }
 list.onchange=()=>{if(allowDiscard())load(list.value);else list.value=layout.uid}
 $('pubSave').onclick=async()=>{
  if(inBin(layout.folder)){status.textContent='请先恢复或新建所属项目';return}
  if(!ready){status.textContent='预览未完成，请检查原图和排版';return}
  if(!layout.items.length||!layout.name.trim()){status.textContent='请填写拼图名称并添加面板';return}
  dlg.inert=true
  try{
   if(!await stateStore.drain()||unsaved.size)throw Error('还有未保存的图件修改')
   const saved=structuredClone(layout)
   saved.uid||=crypto.randomUUID();saved.folder??=0
   for(const p of saved.items)if(p.photo&&images.has(p.photo))await bytesFor(p.photo,images.get(p.photo))
   const updated={...book,lastBoard:saved.uid,boards:[...(book.boards||[]).filter(b=>b.uid!==saved.uid),saved]}
   await commitBook(updated);drawTree();layout=saved;lastId=saved.uid;dirty=false;history=[];options();sync()
   status.textContent='拼图已保存 · 项目图引用原始图件'
  }catch(e){error(e)}finally{dlg.inert=false}
 }
 $('pubRefresh').onclick=()=>{cache.clear();render()}
 $('pubAdd').onclick=()=>add(panel(sourceList.value))
 $('pubBlank').onclick=()=>add({blank:true})
 $('pubPrev').onclick=()=>swap(index-1)
 $('pubNext').onclick=()=>swap(index+1)
 $('pubSwap').onclick=()=>editLayout(()=>layout.items[index]=panel(sourceList.value))
 $('pubRemove').onclick=()=>editLayout(()=>layout.items.splice(index,1))
 $('pubUndo').onclick=()=>{if(history.length){[layout,index]=history.pop();dirty=true;sync();render()}}
 $('pubEdit').onclick=async()=>{
  const f=find(layout.items[index]?.id)
  if(!f||f.bin)return
  if(dirty){await $('pubSave').onclick();if(dirty)return}
  dlg.close();await switchFig(f)
 }
 for(const [id,k] of Object.entries(fields)){
  const el=$(id)
  el.onchange=()=>{
   if(!el.checkValidity()||el.type==='number'&&!el.value){sync();return}
   const v=el.type==='number'||k==='cols'?+el.value:el.value
   if(layout[k]!==v)editLayout(()=>layout[k]=v)
  }
 }
 $('pubPhoto').onclick=()=>$('pubFile').click()
 async function addPhotos(files){
  try{
   for(const file of files){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type))continue
    if(layout.items.length>=26)throw Error('最多 26 个面板')
    const bytes=await file.arrayBuffer(),hash=await digest(bytes)
    if(!dlg.open)return
    images.set(hash,bytes);add({photo:hash,type:file.type,name:file.name})
   }
  }catch(e){error(e)}
 }
 $('pubFile').onchange=e=>{addPhotos([...e.target.files]);e.target.value=''}
 dlg.onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();addPhotos([...e.clipboardData.files])}}
 const slot=el=>el?.closest('[data-slot]')?.dataset.slot
 page.onpointerdown=e=>{
  const i=slot(e.target)
  if(i==null||e.button!==0)return
  select(+i);dragging=e.pointerId
 }
 page.onpointerover=e=>{
  if(dragging===e.pointerId&&e.buttons===1){
   page.querySelector('.target')?.classList.remove('target')
   e.target.closest('[data-slot]')?.classList.add('target')
  }
 }
 dlg.addEventListener('pointerup',e=>{
  if(dragging!==e.pointerId)return
  dragging=null;page.querySelector('.target')?.classList.remove('target')
  const i=slot(document.elementFromPoint(e.clientX,e.clientY))
  if(i!=null)swap(+i)
 })
 page.ondblclick=()=>{if(!$('pubEdit').disabled)$('pubEdit').click()}
 window.addEventListener('beforeunload',e=>{if(dlg.open&&dirty){e.preventDefault();e.returnValue=''}})
}
