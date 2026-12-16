import{spawn as e}from"node:child_process"
;import{existsSync as t,mkdtempSync as r,rmSync as o,writeFileSync as n}from"node:fs";import{tmpdir as i}from"node:os"
;import s from"node:path";import{createInterface as d}from"node:readline"
;import{StringDecoder as a}from"node:string_decoder";import{fileURLToPath as c}from"node:url"
;const u=Symbol.for("buildweave.web.commands");function m(e){return e[u]??={pending:new Set,unresolved:[]}}
export function settled(e){const t=m(e);return!t.pending.size&&!t.unresolved.length}export function activityStep(e){
process.env.BUILDWEAVE_ACTIVITY&&console.error("@buildweave-step "+e)}export async function joinCommands(e,t){
const r=m(e);if(r.pending.size&&activityStep("settle"),t)for(const e of r.pending)e.abort(t)
;await Promise.allSettled([...r.pending].map(e=>e.done));const o=r.timeout;if(delete r.timeout,r.unresolved.length){
const e=t||o||new Error("Command writers remain unverified. Preserve the workspace and inspect the build lock.")
;throw e.unresolved=r.unresolved,e}if(!t&&o)throw o}export function launcher(){
if(process.env.BUILDWEAVE_WEB_COMMAND)return JSON.parse(process.env.BUILDWEAVE_WEB_COMMAND)
;const e=s.dirname(c(import.meta.url)),r=s.resolve(e,"../../../src"),o=t(s.join(r,"buildweave/web_command.py"))?r:s.resolve(e,"../../../..")
;return["win32"===process.platform?"python":"python3","-I","-B","-S","-c","import sys; sys.path.insert(0,sys.argv[1]); from buildweave.web_command import main; sys.exit(main())",o]
}export function invoke(t,a,c,{env:u={},timeout:m=1e4,receive:l}={}){c.throwIfAborted()
;const[p,...f]=launcher(),v=r(s.join(i(),"bw-command-")),w=s.join(v,"cancel");return new Promise((r,g)=>{const h={
...process.env,...u},b=!m&&"--web-command"===f[0];b&&(h.PYINSTALLER_RESET_ENVIRONMENT="1");const E=e(p,f,{cwd:i(),
windowsHide:!0,detached:!0,env:h});let y,_,S,T,A,x="",C=!1;function I(e,n){if(C)return;C=!0,t.evidence=e,
t.timedOut&&e&&(e.timed_out=!0),clearTimeout(_),clearTimeout(S),clearTimeout(A),c.removeEventListener("abort",N),
E.stdin.destroy(),E.stdout.destroy(),E.stderr.destroy(),E.unref();const i=y||n||e?.failure&&new Error(e.failure)
;if(!t.argv||e?.safe)try{o(v,{recursive:!0,force:!0})}catch(t){e&&(e.cleanup_error=t.message)}
y&&e?.owner&&"acquire"===t.action?r(e):i?((i.settlements??=[]).push({file:t.argv?.[0],result:e}),i.settlement??=e,
x&&(i.diagnostic=x),g(i)):r(e)}function O(e){if(!y&&!C){if(t.argv&&activityStep("settle"),y=e,clearTimeout(_),
t.argv)try{n(w,"")}catch(t){e.markerError=t}E.stdin.end(),S=setTimeout(()=>I(null,e),t.argv?2100:t.timedOut?200:1750)}}
const N=()=>O(c.reason instanceof Error?c.reason:new Error("Command cancelled",{cause:c.reason}));_=setTimeout(()=>{
t.timedOut=!0,O(new Error("Inspection or command supervisor timed out: "+(t.argv?.[0]||t.action)))},m||1e4),
c.addEventListener("abort",N,{once:!0}),E.on("error",e=>I({safe:!E.pid},e)),E.stdin.on("error",O),
E.stderr.on("data",e=>{x=(x+e).slice(-4096)}),E.stdout.on("error",O),E.stderr.on("error",O);const j=d({input:E.stdout})
;j.on("error",O),j.on("line",e=>{if(!C)try{const r=JSON.parse(e);if(r.started&&!m)clearTimeout(_);else if(r.result){
if(T=r.result,!1===T.safe)return I(T)
;clearTimeout(_),E.stdin.end(),A=setTimeout(()=>I(T,t.argv?new Error("Command supervisor did not exit after settlement."):void 0),b?1e4:500)
}else(r.settling||r.stdout||r.stderr)&&l(r)}catch(e){O(e)}}),E.on("close",e=>{
T?I(T):I(null,new Error("Command supervisor ended without settlement ("+e+"): "+x))}),E.stdin.write(JSON.stringify({
...t,marker:w,cwd:s.resolve(a)})+"\n"),c.aborted&&N()})}
export function runCommand(e,t,r,o,{env:n,quiet:i=!0,outputEncoding:s="utf8",windowsVerbatimArguments:d=!1,timeout:c=(i?12e4:0),exclusive:u=!1,waitForTree:l=!1,onSettlement:p}={}){
if(o.throwIfAborted(),!e)return Promise.resolve({code:1,output:"Executable is missing."});const f=m(o)
;if(f.timeout)throw f.timeout;if(f.unresolved.length)throw new Error("Previous command ownership remains unresolved.")
;const v=new AbortController;let w="",g="",h="",b=!1;const E={stdout:new a(s),stderr:new a(s)};function y(e,t){
if(!i)return void(t&&process[e].write(t));const r=t?E[e].write(t):E[e].end();w=(w+r).slice(-16384),"stdout"===e?(g+=r,
g.length>16384&&(b=!0),g=g.slice(-16384)):h=(h+r).slice(-16384)}const _={argv:[e,...t],lease:f.lease,exclusive:u,
verbatim:d,waitForTree:l}
;v.step=t[0]?.endsWith("npm-cli.js")&&t.some(e=>["ls","install","ci"].includes(e))?"dependencies":"command",
activityStep(v.step);const S=invoke(_,r,AbortSignal.any([o,v.signal]),{env:n,timeout:c,receive:function(e){
if(e.settling)return p?.();const t=e.stdout?"stdout":"stderr";y(t,Buffer.from(e[t],"base64"))}})
;return f.pending.add(v),v.done=S.then(t=>{
if(!t.safe||!t.output_complete||t.cleanup_error||t.signal_error)throw Object.assign(new Error(t.cleanup_error||t.signal_error||t.observation_error||"Command output or descendant settlement incomplete: "+e),{
settlement:t});return y("stdout"),y("stderr"),{code:t.returncode,output:w.trim(),stdout:g.trim(),stderr:h.trim(),
truncated:b}}).catch(t=>{throw _.timedOut&&(f.timeout??=t),_.evidence?.safe||f.unresolved.push({file:e,
evidence:_.evidence,reason:t.message}),t}).finally(()=>{
f.pending.delete(v),activityStep(f.pending.values().next().value?.step??"native")}),v.done}
export async function underLease(e,t,r){const o=m(t);o.lease=e;try{t.throwIfAborted();const e=await r()
;return await joinCommands(t),t.throwIfAborted(),e}catch(e){throw await joinCommands(t,e),e}finally{delete o.lease}}
