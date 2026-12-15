// Isolated headless regression. Node 22+ and Edge/Chromium, no package install.
// A memory directory double replaces the OS picker. Real CLI processes exchange
// temporary files with that double. Does not grant or verify any user folder.
import fs from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
const browser=process.env.TWOFIG_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const root=await fs.mkdtemp(join(tmpdir(),'tf-qa-')),link=join(root,'link')
await fs.mkdir(link)
const service=process.argv.includes('--shared')&&spawn(process.execPath,[fileURLToPath(new URL('../serve.mjs',import.meta.url))],{
 windowsHide:true,stdio:['ignore','ignore','inherit','ipc'],env:{...process.env,TWOFIG_PORT:'0',TWOFIG_DATA:join(root,'data')}
})
const start=service?await new Promise((resolve,reject)=>{service.once('message',resolve);service.once('exit',()=>reject(Error('server startup')))}):new URL('../index.html',import.meta.url).href
const cli=fileURLToPath(new URL('../twofig.mjs',import.meta.url))
const processEdge=spawn(browser,['--headless=new','--window-size=1300,850','--no-first-run','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+root,start],{windowsHide:true,stdio:'ignore'})
let url,first
async function until(fn){
 for(let i=0;i<150;i++){const v=await fn();if(v)return v;await wait(80)}
 throw Error('test timeout')
}
async function page(desc){
 const ws=new WebSocket(desc.webSocketDebuggerUrl)
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
 let id=0
 const pending=new Map()
 ws.onmessage=e=>{const m=JSON.parse(e.data);pending.get(m.id)?.(m);pending.delete(m.id)}
 function send(method,params={}){return new Promise(resolve=>{pending.set(++id,resolve);ws.send(JSON.stringify({method,id,params}))})}
 async function run(expression){
  const {result:r,error}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  if(error||r.exceptionDetails)throw Error(error?.message||r.exceptionDetails.exception.description)
  return r.result.value
 }
 async function ready(){await until(()=>run("typeof TwoFig!=='undefined' && stateStore.ready"))}
 await ready();return {send,run,ready}
}
function client(mode,lines){
 const child=spawn(process.execPath,[cli,mode,link],{windowsHide:true})
 let buf=''
 child.stdout.on('data',s=>buf+=s)
 const result=new Promise(resolve=>child.on('close',()=>resolve(buf.trim().split('\n').map(s=>JSON.parse(s)))))
 child.stdin.end(lines.map(v=>JSON.stringify(v)).join('\n')+'\n')
 return result
}
try{
 const port=await until(async()=>{try{return (await fs.readFile(join(root,'DevToolsActivePort'),'utf8')).split(/\s/)[0]}catch{return null}})
 url='http://127.0.0.1:'+port
 first=await page(await until(async()=>(await(await fetch(url+'/json/list')).json()).find(t=>t.url===start)))
 const second=await page(await(await fetch(url+'/json/new?'+encodeURIComponent(start),{method:'PUT'})).json())
 const clean=await first.run(`(()=>{
  const v=pptVector(),label=$('labels').children[16].getBBox()
  const gap=Math.min(...geometry(0).sample.filter(p=>p.x>=label.x-34&&p.x<=label.x+label.width).map(p=>p.y-label.y-label.height))
  return [!v.includes('Plateau'),!$('titleVisible').checked,notes.value.includes('Sample A'),gap>5]
 })()`)
 assert.deepEqual(clean,[true,true,true,true])
 const context=await first.run('TwoFig.ai.describe()')
 assert.equal(context.rev,await second.run('stateStore.rev'))
 const common={figure:context.figure,ifRev:context.rev,mode:'apply',ops:[{op:'text.set',id:'title',text:'测试'}, {op:'series.style',id:'demo-0',color:'#009944'}]}
 const request=i=>({...common,requestId:'write-'+i})
 const call=(p,r)=>p.run('TwoFig.ai.batch('+JSON.stringify(r)+')')
 assert.equal((await call(first,request(0))).error,'WRITE_DISABLED')
 for(const p of [first,second])await p.run("$('allowWrite').checked=true")
 assert.equal((await call(first,{...request(0),ops:[...common.ops,{op:'bad'}]})).error,'INVALID_OP')
 if(service)await first.run("globalThis.realFetch=fetch;globalThis.fetch=(p,o)=>p==='/commit'?Promise.reject(Error()):realFetch(p,o)")
 else await first.run("globalThis.originalPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){const r=originalPut.apply(this,args);this.transaction.abort();return r}")
 assert.equal((await call(first,request(0))).error,'STORAGE_FAILURE')
 await first.run('if(shared)globalThis.fetch=realFetch;else IDBObjectStore.prototype.put=originalPut')
 assert.equal(await first.run('stateStore.rev'),context.rev)
 const race=await Promise.all([call(first,request(0)),call(second,request(1))])
 const win=race.findIndex(v=>v.ok)
 assert.ok(win>=0);assert.equal(race[1-win].error,'STALE_REVISION')
 const writer=[first,second][win]
 assert.equal(await writer.run('stack.length'),1)
 assert.equal((await call(writer,{...request(win),ops:common.ops.slice(0,1)})).error,'REQUEST_ID_REUSED')
 await writer.run("$('undo').click();stateStore.drain()")
 assert.equal(await writer.run('data[14].t'),'')
 await writer.run("$('redo').click();stateStore.drain()")
 await writer.send('Page.reload');await wait(500);await writer.ready()
 assert.equal(await writer.run('data[14].t'),'测试')
 await writer.run("$('allowWrite').checked=true")
 assert.equal((await call(writer,request(win))).replayed,true)
 console.log('PASS disabled, invalid, abort, two tabs, ID reuse, undo/redo, reload/replay')
 await writer.send('Page.bringToFront')
 await writer.run(`(async()=>{
  const files=globalThis.testFiles=new Map()
  window.showDirectoryPicker=async()=>({name:'test',keys:async function*(){yield* [...files.keys()]},
   getFileHandle:async n=>({getFile:async()=>new Blob([files.get(n)]),createWritable:async()=>{let text;return {write:async x=>text=x,close:async()=>files.set(n,text)}}})})
  await $('pairTf').onclick()
 })()`)
 await fs.writeFile(join(link,'twofig-session.json'),await writer.run("testFiles.get('twofig-session.json')"))
 async function exchange(mode,messages){
  const result=client(mode,messages)
  const file=await until(async()=>(await fs.readdir(link)).find(n=>n.endsWith('.request')))
  const input=await fs.readFile(join(link,file),'utf8')
  await writer.run('testFiles.set('+JSON.stringify(file)+','+JSON.stringify(input)+');true')
  const dst=file.replace('.request','.response')
  const reply=await until(()=>writer.run('testFiles.get('+JSON.stringify(dst)+')'))
  await fs.writeFile(join(link,dst),reply)
  return result
 }
 const [d]=await exchange('call',[{method:'describe'}]);assert.equal(d.ok,true)
 const msg=(id,method,params)=>({jsonrpc:'2.0',id,method,params})
 const [init,list,answer]=await exchange('mcp',[msg(1,'initialize',{protocolVersion:'2025-06-18'}),msg(2,'tools/list'),msg(3,'tools/call',{name:'twofig_batch',arguments:{...request(2),ifRev:d.rev,ops:[{op:'text.set',id:'title',text:'CLI #2'}]}})])
 assert.ok(init.result);assert.equal(list.result.tools.length,3)
 assert.equal(JSON.parse(answer.result.content[0].text).changed,1)
 assert.equal(await writer.run('data[14].t'),'CLI #2')
 await writer.run("$('stopTf').click()")
 assert.equal(await writer.run("$('allowWrite').checked"),false)
 const summary=await writer.run(`(async()=>{
  openMapping(new TextEncoder().encode('x,A,B,x2,C\\n0,1,2,1,3\\n1,3,,2,5\\n2,6,6,,').buffer,'synthetic.csv')
  const boxes=$('bindings').children
  boxes[3].querySelector('input').checked=false;boxes[4].querySelector('select').value='c3'
  await $('confirmMap').onclick()
  const desc=TwoFig.ai.describe(),params={figure:desc.figure,ifRev:desc.rev}
  if(desc.curves!==3)throw Error('import')
  $('allowWrite').checked=true
  const result=await TwoFig.ai.batch({...params,mode:'apply',requestId:'exclude',ops:[{op:'points.exclude',id:desc.items[1].id,rows:[0,1],reason:'test'}]})
  const count=TwoFig.summary().quality[1].plotted
  const undo=stack.length
  $('undo').click();await stateStore.drain()
  const after=TwoFig.summary().quality[1].plotted
  const manual=await TwoFig.ai.batch({...params,mode:'apply',requestId:'stale',ops:[{op:'text.set',id:'title',text:'overwrite'}]})
  return [result.ok,count,undo,after,manual.error,document.querySelectorAll('#lines [data-line]').length]
 })()`)
 assert.deepEqual(summary,[true,1,1,2,'STALE_REVISION',3])
 console.log('PASS import, exclusion, durable manual undo, stale AI rejection')
 console.log('PASS CLI describe, MCP handshake/list/apply, disconnect (simulated folder handles)')
 const ui=await writer.run(`(async()=>{
  const before=pptVector()
  for(const b of document.querySelectorAll('#themes button')){b.click();if(before!==pptVector())throw Error('theme changed SVG')}
  $('leftTab').click();$('rightTab').click()
  const folded=main.classList.contains('wide')&&main.classList.contains('noSide')
  $('leftTab').click();$('rightTab').click()
  const r=stage.getBoundingClientRect()
  stage.dispatchEvent(new WheelEvent('wheel',{clientX:r.left+100,clientY:r.top+100,deltaY:-100}))
  const enlarged=zoom>1
  $('fit').click()
  return [folded,enlarged,zoom,panX,panY]
 })()`)
 assert.deepEqual(ui,[true,true,1,0,0])
 const many=await writer.run("(async()=>{const line=Array.from({length:17},(_,i)=>i);openMapping(new TextEncoder().encode([line.map(i=>'Long curve '+i),line,line.map(i=>i+1)].join('\\n')).buffer,'many.csv');$('selectAll').click();$('bindings').children[0].querySelector('input').checked=false;await $('confirmMap').onclick();return [series.length,$('visibility').childElementCount,$('linePage').textContent,$('mapError').textContent]})()")
 assert.deepEqual(many,[16,8,'1/4',''])
 assert.deepEqual(await writer.run("singleLine(14);[$('linePage').textContent,document.querySelectorAll('#visibility button.active').length]"),['4/4',1])
 await writer.run("singleLine(14);notes.value='shared note';saveNote();stateStore.drain()")
 await second.send('Page.reload');await wait(550);await second.ready()
 assert.deepEqual(await second.run("[series.length,notes.value,document.documentElement.dataset.theme]"),[16,'shared note','compact'])
 console.log('PASS themes, SVG identity, panel toggles, zoom, curve paging, shared notes')
 const check=await writer.run(`(async()=>{
  const svg=new DOMParser().parseFromString(pptVector(),'image/svg+xml').documentElement
  const colors=[...svg.querySelectorAll('#lines [clip-path]')].slice(0,6).map(p=>p.getAttribute('stroke'))
  const black=[...svg.querySelectorAll('text')].every(t=>t.getAttribute('fill')==='#000000')
  await $('boardBtn').onclick()
  $('pubSource').selectedIndex=0
  for(let i=0;i<4;i++)$('pubAdd').click()
  return [colors,black,svg.getAttribute('viewBox')===chart.getAttribute('viewBox'),!svg.querySelector('#tools')]
 })()`)
 assert.deepEqual(check,[['#E88460','#60C7AC','#15A8A4','#289BC2','#477AC2','#364C86'],true,true,true])
 await until(()=>writer.run("!$('pubCopy').disabled"))
 const board=await writer.run(`(async()=>{
  await $('pubSave').onclick()
  const frames=[...$('pubPage').querySelectorAll('[data-slot]')]
  $('pubClose').click()
  return [frames.length,frames[0].lastElementChild.getAttribute('width')<frames[4].lastElementChild.getAttribute('width'),book.boards.length]
 })()`)
 assert.deepEqual(board,[5,true,1])
 await writer.run("document.querySelector('#tree summary .binAction').click()")
 assert.equal(await writer.run("$('binDetail').textContent.includes('1 张拼图')"),true)
 await writer.run("$('binConfirm').click()")
 await wait(500)
 await until(()=>writer.run("book.current===null&&!$('emptyState').hidden"))
 await writer.run("$('openBin').click();$('binRows').querySelector('button').click()")
 await wait(550);await writer.ready()
 assert.deepEqual(await writer.run("[series.length,notes.value,book.bin.length,book.boards.length,book.figs.some(f=>f.bin)]"),[16,'shared note',0,1,false])
 await writer.run("document.querySelector('#tree .treeEntry:last-child .binAction').click();$('binConfirm').click()")
 await until(()=>writer.run("!!book.boards[0].bin"))
 await writer.run("$('openBin').click();$('binRows').querySelector('button').click()")
 await until(()=>writer.run("!book.boards[0].bin"))
 console.log('PASS plot palette, black labels, 3+2 layout, project and board recovery')
}finally{
 if(service)service.kill()
 if(first)await first.send('Browser.close').catch(()=>{})
 else processEdge.kill()
 await wait(850)
 if(root.startsWith(join(tmpdir(),'tf-qa-')))await fs.rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:400}).catch(()=>console.warn('Temporary browser profile retained: '+root))
}
