import{spawn as e,spawnSync as t}from"node:child_process";import o from"node:fs/promises";import r from"node:path"
;import{StringDecoder as n}from"node:string_decoder";export async function executable(e){
const t=[...(process.env.PATH||"").split(r.delimiter)]
;process.env.CARGO_HOME&&t.push(r.join(process.env.CARGO_HOME,"bin")),
process.env.USERPROFILE&&t.push(r.join(process.env.USERPROFILE,".cargo/bin"));for(const n of t){
const t=r.join(n,e+("win32"===process.platform?".exe":""));try{if((await o.stat(t)).isFile())return t}catch{}}
return null}
export function command(o,r,s,i,{env:d={},quiet:c=!0,windowsHide:p=!0,windowsVerbatimArguments:l=!1,outputEncoding:u="utf8"}={}){
return i.throwIfAborted(),o?new Promise((a,m)=>{const w=e(o,r,{cwd:s,shell:!1,windowsHide:p,windowsVerbatimArguments:l,
detached:"win32"!==process.platform,env:{...process.env,...d},
stdio:c?["ignore","pipe","pipe"]:["ignore","inherit","inherit"]});let f="",v="",E="",b=!1;if(c){const e={
stdout:new n(u),stderr:new n(u)},t=(t,o,r=!1)=>{const n=r?e[o].end():e[o].write(t);f=(f+n).slice(-16384),
"stdout"===o?(v+=n,v.length>16384&&(b=!0),v=v.slice(-16384)):E=(E+n).slice(-16384)}
;w.stdout.on("data",e=>t(e,"stdout")),w.stderr.on("data",e=>t(e,"stderr")),w.stdout.on("end",()=>t(null,"stdout",!0)),
w.stderr.on("end",()=>t(null,"stderr",!0))}const h=()=>{
if(null===w.exitCode&&w.pid)if("win32"===process.platform)t("taskkill.exe",["/PID",String(w.pid),"/T","/F"],{
stdio:"ignore",windowsHide:!0});else try{process.kill(-w.pid,"SIGTERM")}catch(e){"ESRCH"!==e.code&&m(e)}}
;i.addEventListener("abort",h,{once:!0}),w.once("error",e=>{i.removeEventListener("abort",h),m(e)}),w.once("close",e=>{
i.removeEventListener("abort",h),i.aborted?m(i.reason):a({code:e,output:f.trim(),stdout:v.trim(),stderr:E.trim(),
truncated:b})}),i.aborted&&h()}):Promise.resolve({code:1,output:"Executable is missing."})}
