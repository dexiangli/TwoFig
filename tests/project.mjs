// Isolated smoke test and end-to-end timing, including three cold Node starts.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {once} from 'node:events'
const dir=mkdtempSync(join(tmpdir(),'tf-project-'))
const env={...process.env,TWOFIG_DATA:dir,TWOFIG_PORT:'0'}
const file=name=>fileURLToPath(new URL('../'+name,import.meta.url))
const service=spawn(process.execPath,[file('serve.mjs')],{env,windowsHide:true,stdio:['ignore','ignore','inherit','ipc']})
const run=(req,write=true,mcp=false)=>{
 const args=[file('twofig.mjs'),mcp?'project-mcp':'project',dir]
 if(write)args.push('--write')
 const r=spawnSync(process.execPath,args,{env,windowsHide:true,input:JSON.stringify(req)+'\n',encoding:'utf8'})
 if(r.stderr)console.error(r.stderr)
 assert.equal(r.status,0,r.stderr)
 return JSON.parse(r.stdout)
}
async function verifyEdge(url){
 const profile=join(dir,'browser')
 const exe=process.env.TWOFIG_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
 const browser=spawn(exe,['--headless=new','--no-first-run','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,url],{windowsHide:true,stdio:'ignore'})
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 let ws
 try{
  async function until(fn){
   for(let n=0;n<120;n++){const v=await fn();if(v)return v;await wait(100)}
   throw Error('Edge timeout')
  }
  const port=await until(()=>{try{return readFileSync(join(profile,'DevToolsActivePort'),'utf8').split(/\s/)[0]}catch{return null}})
  const page=await until(async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(p=>p.url===url))
  ws=new WebSocket(page.webSocketDebuggerUrl)
  await once(ws,'open')
  let id=0
  function evaluate(expression){
   return new Promise((resolve,reject)=>{
    ws.onmessage=e=>{
     const msg=JSON.parse(e.data)
     if(msg.id!==id)return
     if(msg.error||msg.result.exceptionDetails)return reject(Error(JSON.stringify(msg)))
     resolve(msg.result.result.value)
    }
    ws.send(JSON.stringify({id:++id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))
   })
  }
  await until(()=>evaluate("typeof TwoFig!=='undefined'&&stateStore.ready"))
  assert.deepEqual(await evaluate("[values.length,notes.value,geometry(0).x[0]>geometry(0).x[999],book.boards[0].items.length]"),[1000,'Note 0',true,6])
  await evaluate("$('boardBtn').onclick()")
  await until(()=>evaluate("!$('pubCopy').disabled"))
  assert.deepEqual(await evaluate("[document.querySelectorAll('#pubPage [data-slot]').length,document.querySelectorAll('#pubPage path[stroke=\"#15a8a4\"]').length]"),[6,6])
  console.log('PASS Edge loaded six linked panels, styles, notes, reverse X')
 }finally{
  if(ws?.readyState===1){ws.send(JSON.stringify({id:999,method:'Browser.close'}));ws.close()}
  else browser.kill()
  await wait(750)
 }
}
let db
try{
 const [url]=await once(service,'message')
 const files=Array.from({length:6},(_,i)=>'sample'+i+'.csv')
 const figures=files.map((name,i)=>({file:i,x:'c0',y:'c1',name:'Panel '+i,note:'合成数据 '+i}))
 files.forEach((name,i)=>writeFileSync(join(dir,name),'x,Y (V)\n'+Array.from({length:1000},(_,j)=>j+','+(j+i)).join('\n')))
 const plan={files,figures,folder:'Test batch',defaults:{xTitle:'Time',legend:false,reverseX:true,lines:[{color:'#15a8a4',width:4}]},board:{name:'Six plots',cols:3}}
 const start=performance.now()
 const first=run({mode:'inspect',files},false)
 assert.ok(first.ok,JSON.stringify(first))
 assert.equal(first.files[0].rows,1000)
 const preview=run({...plan,mode:'preview',ifRev:first.rev},false)
 assert.equal(preview.ok,true,JSON.stringify(preview))
 const req={...plan,mode:'apply',requestId:'six-1',ifRev:preview.rev}
 const reply=run(req)
 const elapsed=Math.round(performance.now()-start)
 assert.equal(reply.ok,true,JSON.stringify(reply));assert.equal(reply.panels,6)
 console.log('6 x 1000 rows, 3 CLI processes:',elapsed,'ms,', [first,preview,reply].reduce((n,v)=>n+Buffer.byteLength(JSON.stringify(v))+1,0),'response bytes')
 db=new DatabaseSync(join(dir,'workspace.sqlite'))
 const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n
 const saved=()=>db.prepare('SELECT v FROM records WHERE k=?').get('TwoFig.demo.inline.v1.book').v
 const before=saved()
 assert.equal(count('sources'),6);assert.equal(count('figures'),6)
 assert.equal(JSON.parse(before).boards[0].items.length,6)
 assert.equal(run(req).replayed,true)
 assert.equal(run({...req,folder:'other'}).error,'REQUEST_ID_REUSED')
 assert.equal(run(req,false).error,'WRITE_DISABLED')
 assert.equal(run({...req,requestId:'conflict'}).error,'STALE_REVISION')
 assert.equal(run({mode:'inspect',files:['../x.csv']}).error,'FILE_OUTSIDE_SCOPE')
 assert.equal(run({...req,requestId:'bad',ifRev:reply.rev,figures:[...figures,{file:0,name:'bad',x:'c0',y:'c9'}]}).index,6)
 assert.equal(saved(),before)
 const patch={mode:'apply',requestId:'patch',ifRev:reply.rev,files,figures:reply.ids.map((id,i)=>({id,note:'Note '+i,yRange:[0,1100,5]}))}
 db.exec("CREATE TRIGGER fail_write BEFORE UPDATE ON records BEGIN SELECT RAISE(ABORT,'injected'); END")
 // INSERT OR REPLACE executes INSERT triggers.
 db.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON records WHEN NEW.v='Note 3' BEGIN SELECT RAISE(ABORT,'injected'); END")
 const all=()=>db.prepare('SELECT * FROM figures ORDER BY k').all()
 const old=all()
 assert.equal(run(patch).ok,false);assert.deepEqual(all(),old);assert.equal(count('project_receipts'),1)
 db.exec('DROP TRIGGER fail_insert;DROP TRIGGER fail_write')
 const written=run(patch)
 assert.equal(written.ok,true,JSON.stringify(written))
 assert.equal(count('sources'),6)
 assert.equal(count('project_receipts'),2)
 const html=await (await fetch(url)).text()
 assert.ok(html.includes('Note 5'))
 const result=run({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'twofig_project',arguments:{mode:'inspect',folder:plan.folder}}},false,true)
 assert.equal(JSON.parse(result.result.content[0].text).total,6)
 if(process.argv.includes('--edge'))await verifyEdge(url)
 writeFileSync(join(dir,files[0]),'x,y\n1,2')
 assert.equal(run({...patch,ifRev:written.rev,requestId:'changed-file'}).error,'STALE_REVISION')
 console.log('PASS preview, apply, replay, revision, rollback, scope, file drift, notes, MCP, workspace')
}finally{
 db?.close();service.kill()
 if(service.exitCode===null&&service.signalCode===null)await once(service,'exit')
 rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
