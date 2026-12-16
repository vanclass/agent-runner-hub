import e from"node:path";import{setTimeout as o}from"node:timers/promises";import{invoke as t}from"./command.mjs"
;export function unsafe(o,t){
return new Error("Build lock recovery blocked: "+t+". Lock: "+o+". Inspect owner.json and process access. Let the active operation finish. If owner and child writers are independently verified stopped, remove only this "+e.basename(o)+" and retry; otherwise preserve it.")
}export async function acquireLease(r,i,n,a,s="build.lock"){const c=e.join(i,s);let u=0;for(;;){n.throwIfAborted()
;const e=await t({action:"acquire",lock:c,root:r,pid:process.pid},r,n,{timeout:1750}).catch(e=>{
throw n.throwIfAborted(),unsafe(c,e.message)});if(e.owner?.processIdentity&&e.generation)try{return n.throwIfAborted(),
e.recovered&&a("Recovered abandoned checkout build lock","Continuing through normal exclusive build acquisition."),e
}catch(o){try{await releaseLease(e)}catch(e){o.releaseError=e}throw o}
if(e.incomplete&&++u>8)throw unsafe(c,"owner metadata is incomplete");await o(250,void 0,{signal:n})}}
export async function releaseLease(e){await t({action:"release",...e},e.owner.root,(new AbortController).signal,{
timeout:1750}).catch(o=>{throw unsafe(e.lock,o.message)})}
