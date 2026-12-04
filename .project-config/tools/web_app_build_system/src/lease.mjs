import e from"node:fs/promises";import{readFileSync as t,writeFileSync as n}from"node:fs";import r from"node:path"
;import{spawnSync as o}from"node:child_process";import{randomUUID as i}from"node:crypto"
;import{setTimeout as a}from"node:timers/promises";const s=250,c=8,d=1e4;export function unsafe(e,t){
return new Error("Build lock recovery blocked: "+t+". Lock: "+e+". Inspect owner.json and process access. Let the active operation finish. If owner and child writers are independently verified stopped, remove only this "+r.basename(e)+" and retry; otherwise preserve it.")
}export async function observeProcess(t){try{if("win32"===process.platform){
const e=o("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-Command","$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId="+t+"'; if ($null -eq $p) { 'absent' } else { $s=Get-Process -Id $p.ProcessId -ErrorAction Stop; 'windows-filetime:' + $s.StartTime.ToUniversalTime().ToFileTimeUtc().ToString() }"],{
encoding:"utf8",windowsHide:!0,timeout:d});if(e.error||0!==e.status)return{state:"unknown"};const n=e.stdout.trim()
;return"absent"===n?{state:"absent"}:/^windows-filetime:\d+$/.test(n)?{state:"active",identity:n}:{state:"unknown"}}
if("linux"===process.platform){let n;try{n=await e.readFile("/proc/"+t+"/stat","utf8")}catch(e){return{
state:"ENOENT"===e.code?"absent":"unknown"}}
const r=n.slice(n.lastIndexOf(")")+2).split(" "),o=(await e.readFile("/proc/sys/kernel/random/boot_id","utf8")).trim()
;return/^\d+$/.test(r[19])&&o?{state:"active",identity:"linux-boot-start:"+o+":"+r[19]}:{state:"unknown"}}
const n=o("ps",["-p",String(t),"-o","lstart="],{encoding:"utf8",timeout:d})
;return 1!==n.status||n.stdout.trim()?0===n.status&&n.stdout.trim()?{state:"active"}:{state:"unknown"}:{state:"absent"}
}catch{return{state:"unknown"}}}async function u(t){const n=await e.lstat(t,{bigint:!0})
;if(!n.isDirectory()||n.isSymbolicLink()||await e.realpath(t)!==t)throw unsafe(t,"indirect lock directory")
;const o=r.join(t,"owner.json"),i=await e.lstat(o)
;if(!i.isFile()||i.isSymbolicLink())throw unsafe(t,"indirect owner metadata");const a=await e.readFile(o,"utf8");return{
generation:[n.dev,n.ino,n.birthtimeNs].join(":"),e:a,owner:JSON.parse(a)}}async function w(e,t){
if(!t||t.root!==e||!Number.isSafeInteger(t.pid)||t.pid<=0||t.pid>4294967295||"string"!=typeof t.token||!t.token.trim()||t.token.length>128)return"invalid root, PID or token"
;if(Object.hasOwn(t,"schema")&&(1!==t.schema||!Number.isSafeInteger(t.children)||t.children<0||null!==t.processIdentity&&"string"!=typeof t.processIdentity))return"invalid extended owner metadata"
;const n=await observeProcess(t.pid)
;return"active"===n.state?t.processIdentity&&!n.identity?"process creation identity is unverifiable":t.processIdentity&&t.processIdentity!==n.identity?"PID reuse or process identity mismatch":"active":"absent"!==n.state?"process liveness is unverifiable":t.processIdentity&&1===t.schema&&0===t.children?/^(windows-filetime:\d+|linux-boot-start:[\w-]+:\d+|darwin-start:.+)$/.test(t.processIdentity)?"abandoned":"invalid process identity":"owner exited; child-writer settlement is unverified"
}async function f(t,n,o){const i=r.join(t,"recovery.guard");try{await e.mkdir(i)}catch(e){
if(["EEXIST","ENOENT"].includes(e.code))return!1;throw e}const a=await e.lstat(i,{bigint:!0});try{const i=await u(t)
;if(i.generation!==n.generation||i.e!==n.e||!await o(i.owner))return!1;const a=await u(t)
;if(a.generation!==n.generation||a.e!==n.e)return!1
;if((await e.readdir(t)).some(e=>!["owner.json","recovery.guard"].includes(e)))throw unsafe(t,"unexpected lock contents")
;await e.unlink(r.join(t,"owner.json"))}finally{const t=await e.lstat(i,{bigint:!0}).catch(()=>null)
;t?.ino===a.ino&&t?.dev===a.dev&&await e.rmdir(i)}try{await e.rmdir(t)}catch(e){
if(!["ENOENT","ENOTEMPTY","EEXIST"].includes(e.code))throw e;return!1}return!0}
export async function acquireLease(t,n,o,c,d="build.lock"){const l=r.join(n,d);let p=0;for(;;){o.throwIfAborted();try{
await e.mkdir(l);break}catch(e){if("EEXIST"!==e.code)throw e}let n;try{n=await u(l)}catch(e){
if(("ENOENT"===e.code||e instanceof SyntaxError)&&++p<=8){await a(s,void 0,{signal:o});continue}
throw unsafe(l,"owner metadata is incomplete, malformed or inaccessible")}const r=await w(t,n.owner)
;if("abandoned"===r){const e=await f(l,n,async e=>(o.throwIfAborted(),"abandoned"===await w(t,e)))
;if(!e)throw unsafe(l,"lock generation changed or another recovery is in progress; retry")
;c("Recovered abandoned checkout build lock","Continuing through normal exclusive build acquisition.");continue}
if("active"!==r)throw unsafe(l,r);p=0,await a(s,void 0,{signal:o})}const m=await observeProcess(process.pid),h={
schema:1,pid:process.pid,root:t,token:i(),processIdentity:m.identity||null,children:0}
;return await e.writeFile(r.join(l,"owner.json"),JSON.stringify(h),{flag:"wx"}),{lock:l,owner:h,
generation:(await u(l)).generation}}export function childWriter(e){if(!e)return()=>{}
;const o=r.join(e.lock,"owner.json"),i=r=>{const i=JSON.parse(t(o,"utf8"))
;if(i.token!==e.owner.token||i.root!==e.owner.root)throw unsafe(e.lock,"writer lease changed");i.children+=r,
n(o,JSON.stringify(i))};i(1);let a=!1;return()=>{a||(i(-1),a=!0)}}export async function releaseLease(e){let t;try{
t=await u(e.lock)}catch(e){if("ENOENT"===e.code)return;throw e}
if(t.generation!==e.generation||t.owner.token!==e.owner.token)return
;if(["root","pid","processIdentity"].some(n=>t.owner[n]!==e.owner[n]))return
;if(0!==t.owner.children)throw unsafe(e.lock,"child-writer settlement is unverified")
;if(!await f(e.lock,t,async t=>["root","pid","token","processIdentity"].every(n=>t[n]===e.owner[n])))throw unsafe(e.lock,"lease changed or recovery guard is busy; lock preserved")
}
