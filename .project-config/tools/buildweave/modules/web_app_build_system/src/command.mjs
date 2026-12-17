import{spawn as e}from"node:child_process"
;import{existsSync as t,mkdtempSync as r,rmSync as o,writeFileSync as n}from"node:fs";import{tmpdir as s}from"node:os"
;import i from"node:path";import{createInterface as a}from"node:readline"
;import{StringDecoder as c}from"node:string_decoder";import{fileURLToPath as d}from"node:url"
;const u=Symbol.for("buildweave.web.commands");function l(e){return e[u]??={pending:new Set,unresolved:[]}}
export function settled(e){const t=l(e);return!t.pending.size&&!t.unresolved.length}export function activityStep(e){
process.env.BUILDWEAVE_ACTIVITY&&console.error("@buildweave-step "+e)}export async function joinCommands(e,t){
const r=l(e);if(r.pending.size&&activityStep("settle"),t)for(const e of r.pending)e.abort(t)
;r.pending.size&&await Promise.allSettled([...r.pending].map(e=>e.done));const o=r.timeout;if(delete r.timeout,
r.unresolved.length){
const e=t||o||new Error("Command writers remain unverified. Preserve the workspace and inspect the build lock.")
;throw e.unresolved=r.unresolved,e}if(!t&&o)throw o}export function launcher(){
if(process.env.BUILDWEAVE_WEB_COMMAND)return JSON.parse(process.env.BUILDWEAVE_WEB_COMMAND)
;const e=i.dirname(d(import.meta.url)),r=i.resolve(e,"../../../src"),o=t(i.join(r,"buildweave/web_command.py"))?r:i.resolve(e,"../../../..")
;return["win32"===process.platform?"python":"python3","-I","-B","-S","-c","import sys; sys.path.insert(0,sys.argv[1]); from buildweave.web_command import main; sys.exit(main())",o]
}export function invoke(t,c,d,{env:u={},timeout:l=1e4,receive:m}={}){d.throwIfAborted()
;const[p,...f]=launcher(),v=r(i.join(process.env.BUILDWEAVE_WEB_TEMP||s(),"bw-command-")),w=i.join(v,"cancel")
;return new Promise((r,g)=>{const h={...process.env,...u
},E="win32"===process.platform&&process.env.BUILDWEAVE_WEB_HOST===String(process.ppid),b=!E&&!l&&"--web-command"===f[0]
;E?delete h.PYINSTALLER_RESET_ENVIRONMENT:b&&(h.PYINSTALLER_RESET_ENVIRONMENT="1");const _=e(p,f,{cwd:s(),
windowsHide:!0,detached:!0,env:h});let y,T,S,A,I,O="",L=!1;function N(e,n){if(L)return;L=!0,t.evidence=e,
t.timedOut&&e&&(e.timed_out=!0),clearTimeout(T),clearTimeout(S),clearTimeout(I),d.removeEventListener("abort",C),
_.stdin.destroy(),_.stdout.destroy(),_.stderr.destroy(),_.unref();const s=y||n||e?.failure&&new Error(e.failure)
;if(!t.argv||e?.safe)try{o(v,{recursive:!0,force:!0})}catch(t){e&&(e.cleanup_error=t.message)}
y&&e?.owner&&"acquire"===t.action?r(e):s?((s.settlements??=[]).push({file:t.argv?.[0],result:e}),s.settlement??=e,
O&&(s.diagnostic=O),g(s)):r(e)}function x(e){if(!y&&!L){if(t.argv&&activityStep("settle"),y=e,clearTimeout(T),
t.argv)try{n(w,"")}catch(t){e.markerError=t}_.stdin.end(),S=setTimeout(()=>N(null,e),t.argv?2100:1750)}}
const C=()=>x(d.reason instanceof Error?d.reason:new Error("Command cancelled",{cause:d.reason})),B=()=>{t.timedOut=!0,
x(new Error("Inspection or command supervisor timed out: "+(t.argv?.[0]||t.action)))};T=setTimeout(B,1e4),
d.addEventListener("abort",C,{once:!0}),_.on("error",e=>N({safe:!_.pid},e)),_.stdin.on("error",x),
_.stderr.on("data",e=>{O=(O+e).slice(-4096)}),_.stdout.on("error",x),_.stderr.on("error",x);const D=a({input:_.stdout})
;D.on("error",x),D.on("line",e=>{if(!L)try{const r=JSON.parse(e);if(r.started||r.waiting||r.delivering)clearTimeout(T),
y||(r.delivering?T=setTimeout(B,3500):r.waiting?T=setTimeout(B,1e4):l&&(T=setTimeout(B,l)));else if(r.result){
if(A=r.result,"release"===t.action&&!A.failure){
if(!A.released||A.generation!==t.generation||A.token!==t.owner.token)return N(A,new Error("Checkout release receipt mismatch."))
;t.timedOut&&(y=void 0)}if(!1===A.safe)return N(A);clearTimeout(T),clearTimeout(S),_.stdin.end(),
I=setTimeout(()=>N(A),500)}else(r.settling||r.stdout||r.stderr)&&m(r)}catch(e){x(e)}}),_.on("close",e=>{
A?N(A):N(null,new Error("Command supervisor ended without settlement ("+e+"): "+O))}),_.stdin.write(JSON.stringify({
...t,marker:w,cwd:i.resolve(c)})+"\n"),d.aborted&&C()})}
export function runCommand(e,t,r,o,{env:n,quiet:s=!0,outputEncoding:i="utf8",windowsVerbatimArguments:a=!1,timeout:d=(s?12e4:0),exclusive:u=!1,waitForTree:m=!1,onSettlement:p}={}){
if(o.throwIfAborted(),!e)return Promise.resolve({code:1,output:"Executable is missing."});const f=l(o)
;if(f.timeout)throw f.timeout;if(f.unresolved.length)throw new Error("Previous command ownership remains unresolved.")
;if(e===process.execPath&&1===t.length&&"--version"===t[0]&&s&&!n&&!a&&"utf8"===i&&!m&&!Object.keys(process.env).some(e=>/^(NODE_|LD_|DYLD_)/i.test(e)&&process.env[e]))return Promise.resolve({
code:0,output:process.version,stdout:process.version,stderr:"",truncated:!1});const v=new AbortController
;let w="",g="",h="",E=!1;const b={stdout:new c(i),stderr:new c(i)};function _(e,t){
if(!s)return void(t&&process[e].write(t));const r=t?b[e].write(t):b[e].end();w=(w+r).slice(-16384),"stdout"===e?(g+=r,
g.length>16384&&(E=!0),g=g.slice(-16384)):h=(h+r).slice(-16384)}const y={argv:[e,...t],lease:f.lease,exclusive:u,
verbatim:a,waitForTree:m}
;v.step=t[0]?.endsWith("npm-cli.js")&&t.some(e=>["ls","install","ci"].includes(e))?"dependencies":"command",
activityStep(v.step);const T=invoke(y,r,AbortSignal.any([o,v.signal]),{env:n,timeout:d,receive:function(e){
if(e.settling)return p?.();const t=e.stdout?"stdout":"stderr";_(t,Buffer.from(e[t],"base64"))}})
;return f.pending.add(v),v.done=T.then(t=>{
if(!t.safe||!t.output_complete||t.cleanup_error||t.signal_error)throw Object.assign(new Error(t.cleanup_error||t.signal_error||t.observation_error||"Command output or descendant settlement incomplete: "+e),{
settlement:t});return _("stdout"),_("stderr"),{code:t.returncode,output:w.trim(),stdout:g.trim(),stderr:h.trim(),
truncated:E}}).catch(t=>{throw y.timedOut&&(f.timeout??=t),y.evidence?.safe||f.unresolved.push({file:e,
evidence:y.evidence,reason:t.message}),t}).finally(()=>{
f.pending.delete(v),activityStep(f.pending.values().next().value?.step??"native")}),v.done}
export async function underLease(e,t,r){const o=l(t);o.lease=e;try{t.throwIfAborted();const e=await r()
;return await joinCommands(t),t.throwIfAborted(),e}catch(e){throw await joinCommands(t,e),e}finally{delete o.lease}}
