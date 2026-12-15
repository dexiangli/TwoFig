// TwoFig local project commands. The browser and this adapter share one SQLite
// workspace and one table validator. Never accept SQL or a database path from JSON.
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,realpathSync,lstatSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import model from './model.js'
const base='TwoFig.demo.inline.v1',index=base+'.book'
const hash=b=>createHash('sha256').update(b).digest('hex')
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const check=(test,error='INVALID_PLAN')=>{if(!test)throw Object.assign(Error(error),{reason:error})}
const keys=(o,list)=>check(obj(o)&&Object.keys(o).every(k=>list.split(' ').includes(k)),'UNKNOWN_FIELD')
const text=(v,n=120)=>typeof v==='string'&&v.trim()&&v.length<=n&&!v.includes('\0')
const integer=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi
const number=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi
const bool=v=>typeof v==='boolean'
const canonical=x=>Array.isArray(x)?x.map(canonical):obj(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x
const digest=x=>hash(JSON.stringify(canonical(x)))
const styles='xTitle yTitle xRange yRange reverseX legend title lines tickSize axisSize'
function format(delta,s,bindings){
 const w=delta.work??={}
 const label=(i,attrs)=>Object.assign(delta[i]??={},attrs)
 for(const [k,id] of [['xTitle',12],['yTitle',13]]){
  if(k in s){check(text(s[k],200));label(id,{t:s[k]})}
 }
 for(const [i,k] of ['xRange','yRange'].entries()){
  if(!(k in s))continue
  const v=s[k]
  check(Array.isArray(v)&&v.length===3&&v.slice(0,2).every(x=>number(x,-1e100,1e100))&&v[1]-v[0]>=1e-100&&integer(v[2],1,10),'INVALID_AXIS')
  w['axis'+i]=v
  for(let j=i;j<12;j+=2)if(delta[j])for(const f of ['t','x','y'])delete delta[j][f]
 }
 for(const [k,field] of [['legend','hideLegend'],['title','hideTitle'],['reverseX','reverseX']]){
  if(k in s){
   check(bool(s[k]))
   if(k==='reverseX'&&!!w.reverseX!==s[k])for(let i=0;i<12;i+=2)if(delta[i])delete delta[i].t
   w[field]=k==='reverseX'?s[k]:!s[k]
  }
 }
 for(const [k,lo,hi] of [['tickSize',0,12],['axisSize',12,14]]){
  if(k in s){check(number(s[k],8,48));for(let i=lo;i<hi;i++)label(i,{s:s[k]})}
 }
 if('lines' in s){
  check(Array.isArray(s.lines)&&s.lines.length<=bindings.length)
  for(const [i,line] of s.lines.entries()){
   keys(line,'id name color width mode dots radius hidden')
   const j=line.id===undefined?i:bindings.findIndex(b=>b.id===line.id)
   check(j>=0,'UNKNOWN_SERIES')
   const attrs={}
   for(const [k,v] of Object.entries(line)){
    if(k==='id')continue
    check(k==='color'?typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v):k==='name'?text(v):k==='width'?number(v,.2,16):k==='radius'?number(v,1,12):k==='mode'?['line','dash','points'].includes(v):bool(v),'INVALID_STYLE')
    attrs[k==='color'?'lineColor':k==='name'?'t':k]=v
   }
   label(15+j,attrs)
  }
 }
 if(!Object.keys(w).length)delete delta.work
}
function sources(root,files){
 check(Array.isArray(files)&&files.length<=26,'FILE_LIMIT')
 let total=0
 const known=new Map()
 return files.map(input=>{
  const spec=typeof input==='string'?{name:input}:input
  keys(spec,'name sep encoding header')
  const {name,sep='auto',encoding='utf-8',header=true}=spec
  check(root&&text(name,200)&&!/[\\/:]/.test(name)&&/\.(csv|tsv|txt)$/i.test(name),'FILE_OUTSIDE_SCOPE')
  check(['auto',',','\t',';','space'].includes(sep)&&['utf-8','gb18030','utf-16le'].includes(encoding)&&bool(header))
  const path=join(realpathSync(root),name),st=lstatSync(path)
  check(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&(total+=st.size)<=67108864,'FILE_LIMIT')
  const bytes=readFileSync(path),h=hash(bytes),opts={sep,encoding,header}
  const key=h+JSON.stringify(opts)
  if(!known.has(key)){
   try{known.set(key,model.parseTable(bytes,opts))}catch{check(false,'INVALID_TABLE')}
  }
  return {name,bytes,hash:h,table:known.get(key)}
 })
}
function describeFile(f,offset){
 const {fields,rows}=f.table
 const columns=fields.slice(offset,offset+8).map((col,k)=>{
  let min=Infinity,max=-Infinity
  for(const row of rows){const v=row[offset+k];if(Number.isFinite(v)){min=Math.min(min,v);max=Math.max(max,v)}}
  return {...col,name:col.name.slice(0,64),unit:col.unit.slice(0,24),min,max}
 })
 return {name:f.name,rows:rows.length,columns,total:fields.length,next:fields.length>offset+8?offset+8:null}
}
function snapshot(db){
 const records=new Map(db.prepare("SELECT k,v FROM records WHERE k=? OR k LIKE '%.title' OR k LIKE '%.note' ORDER BY k").all(index).map(r=>[r.k,r.v]))
 const book=JSON.parse(records.get(index)??'{"folders":["示例项目"],"figs":[{"id":"","folder":0}],"current":""}')
 check(Array.isArray(book.folders)&&Array.isArray(book.figs),'INVALID_BOOK')
 const tag=hash(JSON.stringify([[...records],db.prepare('SELECT k,tag FROM figures ORDER BY k').all()]))
 return {book,records,tag}
}
function receipt(db,id){
 if(!id||!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_receipts'").get())return
 return db.prepare('SELECT fingerprint,reply FROM project_receipts WHERE id=?').get(id)
}
function remember(db,id,fingerprint,reply){
 db.exec('CREATE TABLE IF NOT EXISTS project_receipts(id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,reply TEXT NOT NULL)')
 db.prepare('INSERT INTO project_receipts VALUES(?,?,?)').run(id,fingerprint,JSON.stringify(reply))
 db.exec('DELETE FROM project_receipts WHERE rowid NOT IN (SELECT rowid FROM project_receipts ORDER BY rowid DESC LIMIT 64)')
}
function plan(db,req,snap,inputs,apply){
 const {book,records}=snap
 const {folder,figures,board,defaults={}}=req
 keys(defaults,styles)
 check(Array.isArray(figures)&&integer(figures.length,1,26),'FIGURE_LIMIT')
 let dest
 if(folder!==undefined){
  check(text(folder))
  dest=book.folders.findIndex((v,i)=>v===folder&&!book.bin?.some(e=>e.kind==='项目'&&e.folder===i))
  if(dest<0)dest=book.folders.push(folder)-1
 }
 const seen=new Set(),changes=[],used=new Map()
 const stateRead=db.prepare('SELECT v FROM figures WHERE k=?')
 for(const [i,s] of figures.entries()){
  try{
   keys(s,'id file x y name note '+styles)
   let f,old,pairs
   if('id' in s){
    check(!('file'in s||'x'in s||'y'in s)&&text(s.id))
    f=book.figs.find(v=>!v.bin&&(v.id||'demo')===s.id)
    check(f&&!seen.has(f.id),'FIGURE_MISSING_OR_DUPLICATE')
    const row=stateRead.get(base+f.id)
    check(row,'OPEN_LEGACY_FIGURE_FIRST')
    old=JSON.parse(row.v)
    check(old.schema===1&&old.key===base+f.id&&old.binding===JSON.stringify(f.model??null)&&Array.isArray(old.receipts),'INVALID_STATE')
    if(dest!==undefined)f.folder=dest
   }else{
    check(dest!==undefined&&integer(s.file,0,inputs.length-1)&&text(s.name),'NEED_FILE_NAME_FOLDER')
    const input=inputs[s.file],ys=Array.isArray(s.y)?s.y:[s.y]
    const column=x=>typeof x==='string'&&/^c\d+$/.test(x)
    check(integer(ys.length,1,64)&&ys.every(column)&&(column(s.x)||Array.isArray(s.x)&&s.x.length===ys.length&&s.x.every(column)),'INVALID_COLUMNS')
    const bindings=ys.map((y,j)=>({id:'series-'+y,y,x:Array.isArray(s.x)?s.x[j]:s.x}))
    f={id:'.'+randomUUID(),folder:dest,model:{schema:2,hash:input.hash,name:input.name,title:s.name,options:input.table.options,bindings,created:new Date().toISOString()}}
    try{pairs=model.planFor(f.model,input.table,true)}catch{check(false,'INVALID_PAIRS_OR_UNITS')}
    used.set(input.hash,input.bytes);book.figs.push(f)
   }
   seen.add(f.id)
   const k=base+f.id,d=JSON.parse(old?.delta??'{}')
   check(obj(d)&&(!('work'in d)||obj(d.work)),'INVALID_DELTA')
   const bindings=f.model?.bindings||[{id:'demo-0'},{id:'demo-1'}]
   format(d,defaults,bindings);format(d,s,bindings)
   const meta=[]
   if('name'in s){check(text(s.name));meta.push([k+'.title',s.name])}
   if('note'in s){check(typeof s.note==='string'&&s.note.length<=4000);meta.push([k+'.note',s.note])}
   const delta=JSON.stringify(d)
   check(delta.length<=4194304,'DELTA_LIMIT')
   const changed=!old||delta!==old.delta||meta.some(([k,v])=>records.get(k)!==v)
   const state={schema:1,key:k,rev:changed?randomUUID():old.rev,binding:JSON.stringify(f.model??null),delta,receipts:old?.receipts??[]}
   changes.push({f,meta,state,changed,pairs})
  }catch(e){e.index=i;throw e}
 }
 let boardId
 if(board!==undefined){
  keys(board,'name width cols gx gy number note')
  const {name,width=180,cols=0,gx=2,gy=2,number:letter='a',note=''}=board
  check(text(name)&&number(width,60,600)&&integer(cols,0,4)&&number(gx,0,25)&&number(gy,0,25)&&['a','A','(a)','(A)','无'].includes(letter)&&typeof note==='string'&&note.length<=4000,'INVALID_BOARD')
  const count=changes.length,c=Math.min(count,cols||(count<=4?2:count<=9?3:4))
  check((width-(c-1)*gx)/c>=25,'PANEL_TOO_SMALL')
  const folder=dest??changes[0].f.folder
  check(!book.boards?.some(b=>!b.bin&&b.folder===folder&&b.name===name),'BOARD_NAME_EXISTS')
  boardId=randomUUID()
  book.boards??=[]
  book.boards.push({uid:boardId,folder,name,width,cols,gx,gy,number:letter,note,items:changes.map(({f})=>({id:f.id,focus:null}))})
  book.lastBoard=boardId
 }
 if(book.current===null||!records.has(index))book.current=changes[0].f.id
 const result={ok:true,mode:req.mode,count:changes.length,sources:used.size,panels:boardId?changes.length:0}
 if(!apply)return {...result,validPairs:changes.map(c=>c.pairs??null)}
 const put=db.prepare('INSERT OR REPLACE INTO records(k,v) VALUES(?,?)')
 const save=db.prepare('INSERT OR REPLACE INTO figures(k,v,tag) VALUES(?,?,?)')
 const insert=db.prepare('INSERT OR IGNORE INTO sources(hash,bytes) VALUES(?,?)')
 for(const [h,buf] of used)insert.run(h,buf)
 for(const {state,meta,changed} of changes)if(changed){
  for(const [k,v] of meta)put.run(k,v)
  save.run(state.key,JSON.stringify(state),randomUUID())
 }
 put.run(index,JSON.stringify(book))
 put.run(base+'.projectEvent',randomUUID())
 return {...result,ids:changes.map(({f})=>f.id||'demo'),boardId}
}
export function project(req,{root,write=false}={}){
 let db
 try{
  check(obj(req)&&JSON.stringify(req).length<=131072,'INVALID_REQUEST')
  const inspect=req.mode==='inspect',apply=req.mode==='apply'
  check(inspect||apply||req.mode==='preview','BAD_MODE')
  keys(req,inspect?'mode files offset columnOffset folder':'mode files folder defaults figures board ifRev requestId')
  check(!apply||write,'WRITE_DISABLED')
  const home=process.env.TWOFIG_DATA||join(process.env.LOCALAPPDATA,'TwoFig')
  const path=join(home,'workspace.sqlite')
  check(existsSync(path),'START_TWOFIG_ONCE')
  db=new DatabaseSync(path,{readOnly:!apply})
  db.exec('PRAGMA busy_timeout=3000')
  const fingerprint=digest(req)
  const replay=()=>{
   if(!apply)return
   check(typeof req.requestId==='string'&&/^[a-zA-Z0-9._:-]{1,96}$/.test(req.requestId),'BAD_REQUEST_ID')
   const hit=receipt(db,req.requestId)
   if(hit){
    check(hit.fingerprint===fingerprint,'REQUEST_ID_REUSED')
    return {...JSON.parse(hit.reply),replayed:true}
   }
  }
  const prior=replay()
  if(prior)return prior
  const inputs=sources(root,req.files??[])
  const rev=snap=>digest([snap.tag,inputs.map(f=>[f.hash,f.name,f.table.options])]).slice(0,32)
  db.exec('BEGIN')
  const snap=snapshot(db)
  if(inspect){
   const {offset=0,columnOffset=0,folder}=req
   check(integer(offset,0,1e7)&&integer(columnOffset,0,1e6)&&(folder===undefined||text(folder)))
   const all=snap.book.figs.filter(f=>!f.bin&&(folder===undefined||snap.book.folders[f.folder]===folder))
   const figures=all.slice(offset,offset+16).map(f=>({id:f.id||'demo',name:(snap.records.get(base+f.id+'.title')||'响应曲线').slice(0,64),folder:snap.book.folders[f.folder].slice(0,64),lines:f.model?.bindings.length??2}))
   db.exec('COMMIT')
   return {ok:true,rev:rev(snap),write,figures,total:all.length,next:all.length>offset+16?offset+16:null,files:inputs.map(f=>describeFile(f,columnOffset))}
  }
  const before=rev(snap)
  check(req.ifRev===before||!apply&&req.ifRev===undefined,'STALE_REVISION')
  if(!apply)return {...plan(db,req,snap,inputs,false),rev:before}
  db.exec('COMMIT; PRAGMA synchronous=FULL; BEGIN IMMEDIATE')
  const retry=replay()
  if(retry)return retry
  const fresh=snapshot(db)
  check(rev(fresh)===before,'STALE_REVISION')
  const reply=plan(db,req,fresh,inputs,true)
  reply.rev=rev(snapshot(db))
  remember(db,req.requestId,fingerprint,reply)
  db.exec('COMMIT')
  return reply
 }catch(e){
  return {ok:false,error:e.reason||(['ENOENT','EACCES'].includes(e.code)?'FILE_UNAVAILABLE':'WORKSPACE_ERROR'),index:e.index,changed:0}
 }finally{if(db){if(db.isTransaction)db.exec('ROLLBACK');db.close()}}
}
