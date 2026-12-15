// The project transport is explicitly selected. Legacy tools only use the paired directory.
import fs from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
import {join, resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
const [command='help',arg]=process.argv.slice(2)
const headless=['project','project-mcp'].includes(command)
const useMcp=command==='mcp'||command==='project-mcp'
const runProject=headless?(await import('./project.mjs')).project:null
const grant={root:arg&&!arg.startsWith('--')?resolve(arg):undefined,write:process.argv.slice(3).includes('--write')}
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
const tools=headless?[{name:'twofig_project',
 description:'Headless shared workspace. inspect with files (CSV/TSV/TXT basenames) returns rev + stats. preview plan, apply with same files, ifRev and unique requestId. figures: {file:0,x:"c0",y:["c1"],name,note} or {id,...} to edit. defaults and figures accept xTitle,yTitle,xRange/yRange:[min,max,divisions],reverseX,legend,title (boolean),tickSize,axisSize,lines:[{name,color,width,mode,dots}]. Optional board:{name,cols,width,gx,gy,number}. No UI scripts.',
 inputSchema:{type:'object',required:['mode'],additionalProperties:false,properties:{
  mode:{enum:['inspect','preview','apply']},files:{type:'array',items:{anyOf:[string,{type:'object'}]}},folder:string,requestId:string,ifRev:string,
  figures:{type:'array',maxItems:26,items:{type:'object'}},board:{type:'object'},defaults:{type:'object'},offset:{type:'integer'},columnOffset:{type:'integer'}
 }}
}]:methods.map((name,i)=>({name:'twofig_'+name,description:help[i],inputSchema:{type:'object',properties:schemas[i],required:[[],['figure','ifRev','series'],['figure','ifRev','mode','ops']][i],additionalProperties:false}}))
async function mcp(msg){
 const {method,id,params}=msg
 if(id===undefined)return
 const reply={jsonrpc:'2.0',id}
 if(method==='initialize')reply.result={protocolVersion:['2025-11-25','2025-06-18','2025-03-26','2024-11-05'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'TwoFig',version:'1.3'}}
 else if(method==='ping')reply.result={}
 else if(method==='tools/list')reply.result={tools}
 else if(method==='tools/call'&&tools.some(t=>t.name===params?.name)){
  const r=headless?runProject(params.arguments,grant):await request({method:params.name.slice(7),params:params.arguments??{}})
  reply.result={content:[{type:'text',text:JSON.stringify(r)}],isError:!r.ok}
 }else reply.error={code:-32601,message:'Unknown method or tool'}
 print(reply)
}
if(command==='init'){
 await fs.mkdir(dir,{recursive:true,mode:0o700});print({directory:dir})
}else if(command==='describe')print(await request({method:'describe'}))
else if(command==='mcp'||command==='call'||headless){
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(!line.trim())continue
  try{
   const input=JSON.parse(line.replace(/^\uFEFF/,''))
   if(useMcp)await mcp(input);else print(headless?runProject(input,grant):await request(input))
  }catch{print(useMcp?{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}}:fail('INVALID_JSON'))}
 }
}else print({usage:'node twofig.mjs project|project-mcp [inputDir] [--write] or init|describe|call|mcp [linkDir]',guide:'PROJECT.md',stdin:'call: one {"method":"describe","params":{}} per line'})
