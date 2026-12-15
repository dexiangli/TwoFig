// User-selected directory only. Requests never contain filesystem paths.
;(()=>{
 const $id=id=>document.getElementById(id)
 let session=null,running=false,writingFile=false
 const controls=$id('bridgeControls')
 controls.innerHTML='<button id="pairTf">连接专用目录</button><button id="stopTf" hidden>断开连接</button><small id="bridgeStatus">未连接 · 仅本页可用</small><button id="jsonTf">手工 JSON</button>'
 const dialog=document.createElement('dialog')
 dialog.id='jsonDialog'
 dialog.innerHTML='<h3>通用 JSON 请求</h3><p>只执行你核对过的请求。apply 会修改当前图，需先启用写入。</p><textarea id="jsonIn" rows="6" aria-label="请求"></textarea><div class="row"><button id="sendTf" class="primary">执行</button><button id="closeTf">关闭</button></div><textarea id="jsonOut" rows="9" aria-label="结果" readonly></textarea>'
 document.body.append(dialog)
 $id('jsonTf').onclick=()=>{if(!$id('jsonIn').value)$id('jsonIn').value='{"method":"describe","params":{}}';dialog.showModal()}
 $id('closeTf').onclick=()=>dialog.close()
 async function dispatch(packet){
  if(!packet||!['describe','query','batch'].includes(packet.method)||!object(packet.params??{}))return {ok:false,error:'BAD_REQUEST'}
  try{return await TwoFig.ai[packet.method](packet.params??{})}catch{return {ok:false,error:'INTERNAL_ERROR'}}
 }
 $id('sendTf').onclick=async()=>{
  const btn=$id('sendTf');btn.disabled=true
  try{
   const text=$id('jsonIn').value
   if(new Blob([text]).size>16384)throw Error()
   $id('jsonOut').value=JSON.stringify(await dispatch(JSON.parse(text)))
  }catch{$id('jsonOut').value='{"ok":false,"error":"INVALID_JSON_OR_SIZE"}'}
  finally{btn.disabled=false}
 }
 function status(s){$id('bridgeStatus').textContent=s}
 async function put(dir,name,value){
  const h=await dir.getFileHandle(name,{create:true})
  const stream=await h.createWritable()
  try{await stream.write(JSON.stringify(value));await stream.close()}catch(e){await stream.abort().catch(()=>{});throw e}
 }
 const manifest='twofig-session.json'
 async function read(dir,name){
  const h=await dir.getFileHandle(name)
  const f=await h.getFile()
  if(f.size>18432)throw Error('请求过大')
  return JSON.parse(await f.text())
 }
 async function announce(s){
  const now=Date.now()
  await put(s.dir,manifest,{protocol:'twofig/1',token:s.token,figure:s.figure,expires:Math.min(now+60000,s.until)})
  s.heartbeat=now
 }
 async function stop(message='已断开'){
  const old=session;session=null
  $id('allowWrite').checked=false;$id('allowRows').checked=false
  $id('pairTf').hidden=false;$id('stopTf').hidden=true
  status(message)
  if(!old)return
  clearTimeout(old.timer)
  try{if((await read(old.dir,manifest)).token===old.token)await put(old.dir,manifest,{protocol:'twofig/1',expires:0})}catch{}
 }
 async function poll(s){
  if(session!==s||running)return
  running=true
  try{
   if(Date.now()>s.until||s.figure!==(book.current||'demo'))return await stop('已超时或切图，请重新连接')
   if(Date.now()-s.heartbeat>15000){
    if((await read(s.dir,manifest)).token!==s.token)return await stop('会话已更换')
    await announce(s)
   }
   let count=0
   for await(const name of s.dir.keys()){
    if(session!==s||count>=4)break
    if(!/^tf-[a-f0-9-]{36}\.request$/.test(name))continue
    const id=name.slice(3,-8)
    if(s.handled.has(id))continue
    let msg
    try{msg=await read(s.dir,name)}catch{continue}
    if(msg.id!==id||msg.token!==s.token||!Number.isFinite(msg.expires)||msg.expires<Date.now()||msg.expires>Date.now()+60000)continue
    if(session!==s||s.figure!==(book.current||'demo')||Date.now()>s.until)break
    s.handled.add(id);count++
    if(s.handled.size>256)s.handled.delete(s.handled.values().next().value)
    const result=await dispatch(msg.request)
    if(session!==s)break
    await put(s.dir,'tf-'+id+'.response',{id,result})
    s.calls++;s.until=Date.now()+1800000
    status('已连接 · '+s.calls+' 次 · '+(result.ok?'成功':result.error))
   }
  }catch{await stop('目录不可用，请重新连接')}
  finally{running=false;if(session===s)s.timer=setTimeout(()=>poll(s),650)}
 }
 async function connect(dir){
  if(session||!stateStore.ready)throw Error('请等待图件加载')
  for await(const name of dir.keys()){
   if(name===manifest){
    const previous=await read(dir,name)
    if(previous.protocol!=='twofig/1'||previous.expires>Date.now())throw Error('目录已连接或被占用')
   }else if(!/^tf-[a-f0-9-]{36}\.(request|response|tmp)$/.test(name))throw Error('请选空的专用目录，不要选数据或代码目录')
  }
  const s={dir,token:crypto.randomUUID(),figure:book.current||'demo',handled:new Set(),calls:0,until:Date.now()+1800000}
  await announce(s);session=s
  $id('pairTf').hidden=true;$id('stopTf').hidden=false
  status('已连接 · '+dir.name);poll(s)
 }
 $id('pairTf').onclick=async()=>{
  if(!window.showDirectoryPicker){status('请用手工 JSON 或桌面版 Edge');return}
  try{await connect(await window.showDirectoryPicker({mode:'readwrite',id:'twofig-link'}))}
  catch(e){status(e.name==='AbortError'?'未连接':e.message)}
 }
 $id('stopTf').onclick=()=>stop()
 window.addEventListener('twofig-switch',()=>{if(session)stop('已切图，连接关闭')})
 window.addEventListener('pagehide',()=>{if(session)stop()})
})()

// One small check when the user returns. Never reload over a local draft.
if(shared){
 const marker=baseKey+'.projectEvent'
 const reload=document.createElement('button')
 reload.textContent='项目已更新 · 重新载入'
 reload.hidden=true
 reload.onclick=()=>{
  if(stateStore.dirty||stateStore.writing||unsaved.size||busy||!ed.hidden||!caption.hidden||document.querySelector('dialog[open],#rows input')){
   notify('请先保存当前编辑再重新载入');return
  }
  location.reload()
 }
 $('status').after(reload)
 window.addEventListener('focus',async()=>{
  if(!reload.hidden)return
  try{if(await shared.api('field',{k:marker})!==shared.getItem(marker))reload.hidden=false}catch{}
 })
}
