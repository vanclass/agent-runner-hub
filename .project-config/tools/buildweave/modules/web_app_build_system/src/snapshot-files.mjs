import t from"node:fs/promises";import{createHash as e}from"node:crypto";import i from"node:path"
;const r=t=>e("sha256").update(t).digest("hex"),n=(t,e)=>i.relative(t,e).split(i.sep).join("/")
;export const under=(t,e)=>t===e||t.startsWith(e+"/");async function a(r,a,o,s=!1){
const c=new Map,d=e("sha256"),f=e("sha256");return await async function e(l,u=!1){if(o.throwIfAborted(),a.omit(l))return
;const p=i.join(r,l),w=await t.lstat(p,{bigint:!0}).catch(t=>{if(u&&a.generated&&"ENOENT"===t.code)return null;throw t})
;if(!w)return
;if(u&&(!w.isDirectory()||await t.realpath(p)!==p))throw new Error("The input root must be a plain directory.")
;const h=w.isDirectory()?"directory":w.isFile()?"file":w.isSymbolicLink()?"link":null
;if(!h)throw new Error("Unsupported filesystem entry.");const g=Number(0o777n&w.mode),y={kind:h
},m=[l,h,String(w.dev),String(w.ino)];if("link"===h){const e=n(r,await t.realpath(p))
;if(".."===e||e.startsWith("../")||i.isAbsolute(e))throw new Error("An input link points outside this project.")
;Object.assign(y,{target:e,directory:(await t.stat(p)).isDirectory()})}else"file"===h&&(Object.assign(y,{mode:g,
size:String(w.size)}),m.push(String(w.mtimeNs),String(w.ctimeNs)));if(c.set(l,y),d.update(JSON.stringify([...m,y])),
"directory"===h){const r=(await t.readdir(p)).sort()
;if(!a.generated&&r.includes(".project-config")&&(!u||a.shared)&&await t.stat(i.join(p,".project-config/tools/buildweave/manifest.json")).then(()=>!0,t=>{
if("ENOENT"!==t.code)throw t;return!1})){if(a.shared)throw new Error("Shared input contains another Project: "+l)
;return void c.delete(l)}for(const t of r)await e(l?l+"/"+t:t)}else s&&(f.update(JSON.stringify([l,y])),
"file"===h&&f.update(await t.readFile(p,{signal:o})))}(a.prefix,!0),{entries:c,generation:d.digest("hex"),
digest:f.digest("hex")}}async function o(r,n,a,o){const s=e("sha256");for(const[e,c]of a){o.throwIfAborted()
;const a=i.join(n,e);if("directory"===c.kind)await t.mkdir(a,{recursive:!0});else if("file"===c.kind){
const n=await t.readFile(i.join(r,e),{signal:o})
;if(String(n.length)!==c.size)throw new Error("Input size changed during capture.");await t.writeFile(a,n,{flag:"wx",
mode:c.mode,signal:o}),c.mode&process.umask()&&await t.chmod(a,c.mode),s.update(JSON.stringify([e,c])),s.update(n)}else{
const r=i.join(n,c.target),o="win32"===process.platform&&c.directory
;await t.symlink(o?r:i.relative(i.dirname(a),r),a,o?"junction":c.directory?"dir":"file"),s.update(JSON.stringify([e,c]))
}}return s.digest("hex")}
const s=(t,e)=>t.size===e.size&&[...t].every(([t,i])=>JSON.stringify(i)===JSON.stringify(e.get(t)))
;export function acquisitionSpaceError(t,e,i){const r=t.dest??t.path??e
;return new Error("Build snapshot acquisition failed for "+i+' (ENOSPC). Insufficient storage space at "'+r+'". Free space on that volume and retry the build.',{
cause:t})}async function c(t,e,r,n,a){try{return await a()}catch(a){if(e.throwIfAborted(),
"acquisition"===r&&"ENOSPC"===a.code)throw acquisitionSpaceError(a,i.join(n,t.prefix),t.label)
;const o=a.code?" ("+a.code+")":"",s="acquisition"===r?"Check that these inputs are readable, contained in the project and stable during capture.":"Check for build scripts or tools that modify captured inputs."
;throw new Error("Build snapshot "+r+" failed for "+t.label+o+". "+s+" Retry the build.",{cause:a})}}
async function d(e,r,n,a){try{await t.rename(e,r)}catch(t){if("ENOENT"===t.code)return null;throw t}try{
if(await t.realpath(r)!==r)return null;let e;try{e=JSON.parse(await t.readFile(i.join(r,"identity.json"),"utf8"))
}catch(t){if("ENOENT"===t.code||t instanceof SyntaxError)return null;throw t}const o=i.join(r,"tree")
;return e?.generation===a&&/^[a-f0-9]{64}$/.test(e.digest)&&await t.realpath(o)===o?(await t.mkdir(i.dirname(n),{
recursive:!0}),await t.rename(o,n),e.digest):null}catch(t){if("ENOENT"===t.code)return null;throw t}finally{
await t.rm(r,{recursive:!0,force:!0})}}
async function f({scope:e,slot:r,parked:n,destination:a,generation:o,digest:s},c){
for(const r of e.generated)await t.rm(i.join(c,r),{recursive:!0,force:!0});await t.mkdir(n);try{
await t.writeFile(i.join(n,"identity.json"),JSON.stringify({generation:o,digest:s}),{flag:"wx"}),
await t.rename(a,i.join(n,"tree"));try{await t.rename(n,r)}catch(t){
if(!["EEXIST","ENOTEMPTY","EPERM"].includes(t.code))throw t}}finally{await t.rm(n,{recursive:!0,force:!0})}}
export async function captureFiles(e,n,l,u,p){
const w=i.join(l.local,"snapshot-dependencies"),h=(await t.stat(n)).dev===(await t.stat(l.local)).dev
;if(h&&(await t.mkdir(w,{recursive:!0
}),await t.realpath(w)!==w))throw new Error("Build snapshot dependency cache must be a plain tool-owned directory.")
;const g=[];for(const t of u)g.push({scope:t,...await c(t,p,"acquisition",n,()=>a(e,t,p))})
;const y=new Set(g.flatMap(t=>[...t.entries.keys()]));for(const t of g){const{scope:a,entries:s,generation:f}=t
;await c(a,p,"acquisition",n,async()=>{const c=[...s.values()].filter(t=>"link"===t.kind)
;if(c.some(t=>!y.has(t.target)))throw new Error("An input link points outside the selected inputs.")
;if(a.generated&&s.size&&h&&("win32"!==process.platform||!c.length)){const e=r(a.prefix);t.slot=i.join(w,e),
t.parked=i.join(l.staging,"dependency-"+e),t.destination=i.join(n,a.prefix)}
t.cachedDigest=t.slot&&await d(t.slot,t.parked,t.destination,f),t.cachedDigest||(t.digest=await o(e,n,s,p))})}
for(const i of g){const{scope:r,entries:d,cachedDigest:f}=i;f&&await c(r,p,"acquisition",n,async()=>{
const c=await a(n,r,p,!0);f===c.digest&&s(d,c.entries)?i.digest=c.digest:(await t.rm(i.destination,{recursive:!0}),
i.digest=await o(e,n,d,p))})}for(const{scope:t,generation:i,digest:r}of g)await c(t,p,"acquisition",n,async()=>{
const n=await a(e,t,p,!0);if(n.generation!==i||n.digest!==r)throw new Error("Inputs changed during capture.")});let m=!1
;const E=({scope:t,digest:e})=>[t.prefix,e],j=g.filter(({scope:t})=>!t.generated).map(E);return{
source:1===j.length?j[0][1]:r(JSON.stringify(j)),dependencies:g.filter(({scope:t})=>t.generated).map(E),async verify(){
for(const{scope:t,digest:e}of g)await c(t,p,"integrity verification",n,async()=>{
if((await a(n,t,p,!0)).digest!==e)throw new Error("Captured inputs changed during execution.")});m=!0},async recycle(){
if(m)for(const t of g)t.slot&&await f(t,n)}}}
