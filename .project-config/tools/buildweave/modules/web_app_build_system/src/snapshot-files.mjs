import t from"node:fs/promises";import{constants as e}from"node:fs";import{createHash as i}from"node:crypto"
;import r from"node:path";const n=t=>i("sha256").update(t).digest("hex"),a=(t,e)=>r.relative(t,e).split(r.sep).join("/")
;export const under=(t,e)=>t===e||t.startsWith(e+"/");async function o(e,n,o,s=!1){
const c=new Map,d=i("sha256"),f=i("sha256");return await async function i(l,u=!1){if(o.throwIfAborted(),n.omit(l))return
;const p=r.join(e,l),w=await t.lstat(p,{bigint:!0}).catch(t=>{if(u&&n.prefix&&"ENOENT"===t.code)return null;throw t})
;if(!w)return
;if(u&&(!w.isDirectory()||await t.realpath(p)!==p))throw new Error("The input root must be a plain directory.")
;const h=w.isDirectory()?"directory":w.isFile()?"file":w.isSymbolicLink()?"link":null
;if(!h)throw new Error("Unsupported filesystem entry.");const g=Number(0o777n&w.mode),y={kind:h
},m=[l,h,String(w.dev),String(w.ino)];if("link"===h){const i=a(e,await t.realpath(p))
;if(".."===i||i.startsWith("../")||r.isAbsolute(i))throw new Error("An input link points outside this project.")
;Object.assign(y,{target:i,directory:(await t.stat(p)).isDirectory()})}else"file"===h&&(Object.assign(y,{mode:g,
size:String(w.size)}),m.push(String(w.mtimeNs),String(w.ctimeNs)));if(c.set(l,y),d.update(JSON.stringify([...m,y])),
"directory"===h)for(const e of(await t.readdir(p)).sort())await i(l?l+"/"+e:e);else s&&(f.update(JSON.stringify([l,y])),
"file"===h&&f.update(await t.readFile(p,{signal:o})))}(n.prefix,!0),{entries:c,generation:d.digest("hex"),
digest:f.digest("hex")}}async function s(i,n,a,o){for(const[s,c]of a){o.throwIfAborted();const a=r.join(n,s)
;if("directory"===c.kind)await t.mkdir(a,{recursive:!0
});else if("file"===c.kind)await t.copyFile(r.join(i,s),a,e.COPYFILE_EXCL|e.COPYFILE_FICLONE);else{
const e=r.join(n,c.target),i="win32"===process.platform&&c.directory
;await t.symlink(i?e:r.relative(r.dirname(a),e),a,i?"junction":c.directory?"dir":"file")}}}
const c=(t,e)=>t.size===e.size&&[...t].every(([t,i])=>JSON.stringify(i)===JSON.stringify(e.get(t)))
;export function acquisitionSpaceError(t,e,i){const r=t.dest??t.path??e
;return new Error("Build snapshot acquisition failed for "+i+' (ENOSPC). Insufficient storage space at "'+r+'". Free space on that volume and retry the build.',{
cause:t})}async function d(t,e,i,n,a){try{return await a()}catch(a){if(e.throwIfAborted(),
"acquisition"===i&&"ENOSPC"===a.code)throw acquisitionSpaceError(a,r.join(n,t.prefix),t.label)
;const o=a.code?" ("+a.code+")":"",s="acquisition"===i?"Check that these inputs are readable, contained in the project and stable during capture.":"Check for build scripts or tools that modify captured inputs."
;throw new Error("Build snapshot "+i+" failed for "+t.label+o+". "+s+" Retry the build.",{cause:a})}}
async function f(e,i,n,a){try{await t.rename(e,i)}catch(t){if("ENOENT"===t.code)return null;throw t}try{
if(await t.realpath(i)!==i)return null;let e;try{e=JSON.parse(await t.readFile(r.join(i,"identity.json"),"utf8"))
}catch(t){if("ENOENT"===t.code||t instanceof SyntaxError)return null;throw t}const o=r.join(i,"tree")
;return e?.generation===a&&/^[a-f0-9]{64}$/.test(e.digest)&&await t.realpath(o)===o?(await t.mkdir(r.dirname(n),{
recursive:!0}),await t.rename(o,n),e.digest):null}catch(t){if("ENOENT"===t.code)return null;throw t}finally{
await t.rm(i,{recursive:!0,force:!0})}}
async function l({scope:e,slot:i,parked:n,destination:a,generation:o,digest:s},c){
for(const i of e.generated)await t.rm(r.join(c,i),{recursive:!0,force:!0});await t.mkdir(n);try{
await t.writeFile(r.join(n,"identity.json"),JSON.stringify({generation:o,digest:s}),{flag:"wx"}),
await t.rename(a,r.join(n,"tree"));try{await t.rename(n,i)}catch(t){
if(!["EEXIST","ENOTEMPTY","EPERM"].includes(t.code))throw t}}finally{await t.rm(n,{recursive:!0,force:!0})}}
export async function captureFiles(e,i,a,u,p){
const w=r.join(a.local,"snapshot-dependencies"),h=(await t.stat(i)).dev===(await t.stat(a.local)).dev
;if(h&&(await t.mkdir(w,{recursive:!0
}),await t.realpath(w)!==w))throw new Error("Build snapshot dependency cache must be a plain tool-owned directory.")
;const g=[];for(const t of u)g.push({scope:t,...await d(t,p,"acquisition",i,()=>o(e,t,p))})
;const y=new Set(g.flatMap(t=>[...t.entries.keys()]));for(const t of g){const{scope:o,entries:c,generation:l}=t
;await d(o,p,"acquisition",i,async()=>{const d=[...c.values()].filter(t=>"link"===t.kind)
;if(d.some(t=>!y.has(t.target)))throw new Error("An input link points outside the selected inputs.")
;if(o.prefix&&c.size&&h&&("win32"!==process.platform||!d.length)){const e=n(o.prefix);t.slot=r.join(w,e),
t.parked=r.join(a.staging,"dependency-"+e),t.destination=r.join(i,o.prefix)}
t.cachedDigest=t.slot&&await f(t.slot,t.parked,t.destination,l),t.cachedDigest||await s(e,i,c,p)})}for(const r of g){
const{scope:n,entries:a,cachedDigest:f}=r;await d(n,p,"acquisition",i,async()=>{let d=await o(i,n,p,!0)
;if(!f||f===d.digest&&c(a,d.entries)||(await t.rm(r.destination,{recursive:!0}),await s(e,i,a,p),d=await o(i,n,p,!0)),
!c(a,d.entries))throw new Error("The captured tree differs from the input inventory.");r.digest=d.digest})}
for(const{scope:t,generation:r,digest:n}of g)await d(t,p,"acquisition",i,async()=>{const i=await o(e,t,p,!0)
;if(i.generation!==r||i.digest!==n)throw new Error("Inputs changed during capture.")});let m=!1;return{
source:g[0].digest,dependencies:g.slice(1).map(({scope:t,digest:e})=>[t.prefix,e]),async verify(){
for(const{scope:t,digest:e}of g)await d(t,p,"integrity verification",i,async()=>{
if((await o(i,t,p,!0)).digest!==e)throw new Error("Captured inputs changed during execution.")});m=!0},async recycle(){
if(m)for(const t of g)t.slot&&await l(t,i)}}}
