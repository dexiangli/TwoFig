// Node >= 20, standard library only. Never open a browser profile or a data source.
import fs from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
import {join, resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
const [command='help',arg]=process.argv.slice(2)
const dir=resolve(arg||process.env.TWOFIG_DIR||'TwoFig-Link')
const methods=['describe','query','batch']
const print=x=>process.stdout.write(JSON.stringify(x)+'\n')
const fail=error=>({ok:false,error})
async function load(name){
 const file=join(dir,name),s=await fs.lstat(file)
 if(!s.isFile()||s.size>32768)throw Error('INVALID_FILE')
 return JSON.parse(await fs.readFile(file,'utf8'))
}
async function request(packet){
 if(!methods.includes(packet?.method)||Buffer.byteLength(JSON.stringify(packet))>16384)return fail('BAD_REQUEST')
 const id=randomUUID(),file='tf-'+id,expires=Date.now()+20000
 const [tmp,req,res]=['.tmp','.request','.response'].map(s=>join(dir,file+s))
 let staged=false,sent=false
 try{
  const session=await load('twofig-session.json')
  if(session.protocol!=='twofig/1'||!session.token||!(session.expires>Date.now()))return fail('NOT_CONNECTED')
  if(packet.params?.figure!=null&&packet.params.figure!==session.figure)return fail('WRONG_FIGURE')
  await fs.writeFile(tmp,JSON.stringify({id,expires,token:session.token,request:packet}),{flag:'wx',mode:0o600})
  staged=true
  await fs.rename(tmp,req);sent=true
  while(Date.now()<expires){
   await wait(100)
   try{
    const reply=await load(file+'.response')
    if(reply.id===id&&reply.result)return reply.result
   }catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e}
  }
  return fail('TIMEOUT_RETRY_SAME_REQUEST_ID')
 }catch(e){return fail(e.code==='ENOENT'?'NOT_CONNECTED':'LINK_ERROR')}
 finally{
  const paths=sent?[req,res]:staged?[tmp]:[]
  await Promise.all(paths.map(f=>fs.unlink(f).catch(()=>{})))
 }
}
const help=[
 'Read current figure and rev. list=series or columns, optional cursor. Use stable IDs.',
 'Read stats for series or limited rows. Set figure, ifRev, series, scope=working|raw, select=stats|rows. Rows require inclusive rows:[start,end] or xRange, limit<=50.',
 'Set figure, ifRev, mode=preview|apply, ops. apply requires unique requestId, reuse same ID on retry. Ops: series.style(id,color,widthPx), axis.range(axis,min,max), text.set(id,text), points.exclude(id,rows,reason), points.restore(id,rows). Shared axes affect all series.'
]
const string={type:'string'},pair={type:'array',items:{type:'number'},minItems:2,maxItems:2}
const schemas=[
 {list:{enum:['series','columns']},cursor:string,figure:string},
 {figure:string,ifRev:string,series:string,scope:{enum:['raw','working']},select:{enum:['stats','rows']},rows:pair,xRange:pair,limit:{type:'integer',minimum:1,maximum:50},cursor:string},
 {figure:string,ifRev:string,mode:{enum:['preview','apply']},requestId:string,ops:{type:'array',minItems:1,maxItems:32,items:{type:'object'}}}
]
const tools=methods.map((name,i)=>({name:'twofig_'+name,description:help[i],inputSchema:{type:'object',properties:schemas[i],required:[[],['figure','ifRev','series'],['figure','ifRev','mode','ops']][i],additionalProperties:false}}))
async function mcp(msg){
 const {method,id,params}=msg
 if(id===undefined)return
 const reply={jsonrpc:'2.0',id}
 if(method==='initialize')reply.result={protocolVersion:['2025-11-25','2025-06-18','2025-03-26','2024-11-05'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'TwoFig',version:'1.3'}}
 else if(method==='ping')reply.result={}
 else if(method==='tools/list')reply.result={tools}
 else if(method==='tools/call'&&tools.some(t=>t.name===params?.name)){
  const r=await request({method:params.name.slice(7),params:params.arguments??{}})
  reply.result={content:[{type:'text',text:JSON.stringify(r)}],isError:!r.ok}
 }else reply.error={code:-32601,message:'Unknown method or tool'}
 print(reply)
}
if(command==='init'){
 await fs.mkdir(dir,{recursive:true,mode:0o700});print({directory:dir})
}else if(command==='describe')print(await request({method:'describe'}))
else if(command==='mcp'||command==='call'){
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(!line.trim())continue
  try{
   const input=JSON.parse(line.replace(/^\uFEFF/,''))
   if(command==='mcp')await mcp(input);else print(await request(input))
  }catch{print(command==='mcp'?{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}}:fail('INVALID_JSON'))}
 }
}else print({usage:'node twofig.mjs init|describe|call|mcp [directory]',stdin:'call: one {"method":"describe","params":{}} per line'})
