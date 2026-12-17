import e from"node:path";import{invoke as o}from"./command.mjs";export function unsafe(o,r){
return new Error("Build lock recovery blocked: "+r+". Lock: "+o+". Inspect owner.json and process access. Let the active operation finish. If owner and child writers are independently verified stopped, remove only this "+e.basename(o)+" and retry; otherwise preserve it.")
}export async function acquireLease(r,t,n,i,a="build.lock"){const c=e.join(t,a);n.throwIfAborted();const s=await o({
action:"acquire",lock:c,root:r,pid:process.pid},r,n,{timeout:1750}).catch(e=>{throw n.throwIfAborted(),
unsafe(c,e.message)});if(!s.owner?.processIdentity||!s.generation)throw unsafe(c,"invalid ownership receipt");try{
return n.throwIfAborted(),
s.recovered&&i("Recovered abandoned checkout build lock","Continuing through normal exclusive build acquisition."),s
}catch(e){try{await releaseLease(s)}catch(o){e.releaseError=o}throw e}}export async function releaseLease(e){await o({
action:"release",...e},e.owner.root,(new AbortController).signal,{timeout:1750}).catch(o=>{
throw unsafe(e.lock,o.message)})}
