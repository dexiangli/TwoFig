// Single-user loopback workspace. No application files or data directories are served by path.
import {execFile} from 'node:child_process'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
const port=Number(process.env.TWOFIG_PORT||8789)
let host='127.0.0.1:'+port
const root=process.env.TWOFIG_DATA||join(process.env.LOCALAPPDATA,'TwoFig')
mkdirSync(root,{recursive:true})
const db=new DatabaseSync(join(root,'workspace.sqlite'))
db.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS records(k TEXT PRIMARY KEY,v TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS figures(k TEXT PRIMARY KEY,v TEXT NOT NULL,tag TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sources(hash TEXT PRIMARY KEY,bytes BLOB NOT NULL);`)
const base='TwoFig.demo.inline.v1'
const get=k=>db.prepare('SELECT v FROM records WHERE k=?').get(k)?.v??null
const figure=k=>db.prepare('SELECT v,tag FROM figures WHERE k=?').get(k)
const valid=k=>typeof k==='string'&&k.startsWith(base)&&k.length<=150
function check(ok,status=400){if(!ok)throw Object.assign(Error(),{status})}
function atomic(fn){
 db.exec('BEGIN IMMEDIATE')
 try{const r=fn();db.exec('COMMIT');return r}
 catch(e){db.exec('ROLLBACK');throw e}
}
function fields(list){
 for(const [k,prev,v] of list){
  check(valid(k)&&typeof v==='string')
  const old=get(k)
  if(old===v)continue
  check(old===prev,409)
  db.prepare('INSERT OR REPLACE INTO records VALUES(?,?)').run(k,v)
 }
}
function save(k,tag,state){
 check(valid(k)&&state?.key===k&&state.schema===1&&typeof state.rev==='string'&&typeof state.delta==='string'&&Array.isArray(state.receipts))
 check((figure(k)?.tag??null)===tag,409)
 db.prepare('INSERT OR REPLACE INTO figures VALUES(?,?,?)').run(k,JSON.stringify(state),randomUUID())
}
const assets=new Set(['work.css','model.js','state.js','work.js','ai.js','bridge.js','shared.js'])
const server=createServer(async(req,res)=>{
 const path=req.url.slice(1)
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Cross-Origin-Resource-Policy','same-origin')
 res.setHeader('X-Content-Type-Options','nosniff')
 function send(value,type='application/json'){
  res.setHeader('Content-Type',type+'; charset=utf-8')
  res.end(type==='application/json'?JSON.stringify(value):value)
 }
 try{
  check(req.headers.host===host,403)
  if(req.method==='GET'){
   if(path==='health')return send('TwoFig.local.1','text/plain')
   if(!path||path==='index.html'){
    const records=db.prepare("SELECT k,v FROM records WHERE k NOT LIKE '%.points'").all().map(({k,v})=>[k,v])
    const html=readFileSync(new URL('index.html',import.meta.url),'utf8')
    return send(html.replace('/*workspace*/null',()=>JSON.stringify(records).replaceAll('<','\\u003c')).replace('原文件保存在本浏览器','原文件保存在本机共享库'),'text/html')
   }
   check(assets.has(path),404)
   return send(readFileSync(new URL(path,import.meta.url)),path.endsWith('css')?'text/css':'text/javascript')
  }
  check(req.method==='POST'&&req.headers.origin==='http://'+host&&req.headers['x-twofig']==='workspace',403)
  const chunks=[];let size=0
  for await(const part of req){size+=part.length;check(size<=256*1024*1024,413);chunks.push(part)}
  const buf=Buffer.concat(chunks)
  if(/^source\/[a-f0-9]{64}$/.test(path)){
   const hash=path.slice(7)
   if(buf.length){
    check(createHash('sha256').update(buf).digest('hex')===hash)
    db.prepare('INSERT OR IGNORE INTO sources VALUES(?,?)').run(hash,buf)
    return send(true)
   }
   const row=db.prepare('SELECT bytes FROM sources WHERE hash=?').get(hash)
   check(row,404);return send(row.bytes,'application/octet-stream')
  }
  const {k,tag,state,changes,initial}=JSON.parse(buf)
  if(path==='field'&&valid(k))return send(get(k))
  if(path==='load'&&valid(k)){
   const row=figure(k)
   return send(row?{tag:row.tag,state:JSON.parse(row.v)}:{tag:null})
  }
  check(path==='commit',404)
  atomic(()=>{
   if(changes)fields(changes)
   if(state)save(k,tag,state)
   for(const first of initial||[])save(first.key,null,first)
  })
  send(true)
 }catch(e){res.statusCode=e.status||500;res.end()}
})
let url='http://'+host+'/'
function openBrowser(){
 if(process.argv.includes('--open'))execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true})
}
server.on('error',async e=>{
 if(e.code==='EADDRINUSE'&&(await fetch(url+'health').then(r=>r.text()).catch(()=>null))==='TwoFig.local.1'){
  openBrowser();return
 }
 console.error(e.message);process.exitCode=1
})
server.listen(port,'127.0.0.1',()=>{
 host='127.0.0.1:'+server.address().port
 url='http://'+host+'/'
 process.send?.(url);console.log('TwoFig',url,root);openBrowser()
})
