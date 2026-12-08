import t from"node:fs/promises";import e from"node:path";import{createHash as i,randomUUID as r}from"node:crypto"
;import{productInventory as o,writeReleaseEvidence as a}from"./release-evidence.mjs"
;export async function beginResult(i,o){if(await t.mkdir(i,{recursive:!0
}),await t.realpath(i)!==e.resolve(i))throw new Error("Build System local state must be a plain tool-owned directory.")
;const a=r(),n=e.dirname(e.resolve(i)),s=o??e.join(n,"temp","staging");if(await t.mkdir(s,{recursive:!0}),
await t.realpath(s)!==s)throw new Error("Result staging cannot use filesystem indirection.");const c=e.join(s,a)
;return await t.mkdir(c),{id:a,staging:c,output:e.join(c,"app"),local:i,tool:n}}
export async function verifyOutput(i,r="/",o="ViteVanillaTS"){let a=0;await async function r(o){
for(const n of await t.readdir(o)){const s=e.join(o,n),c=await t.lstat(s)
;if(c.isSymbolicLink())throw new Error("Build products cannot contain filesystem indirection.")
;if(c.isDirectory())await r(s);else if(c.isFile()){const r=e.relative(i,s)
;if(/\.(?:[cm]?js|css)\.map$/i.test(n))throw new Error("Output verification failed: source-map artifact "+r+". Disable Vite build.sourcemap and remove generated source maps before retrying.")
;if(/\.(?:[cm]?js|css)$/i.test(n)){const e=await t.readFile(s,"utf8")
;if(/(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL\s*=/.test(e))throw new Error("Output verification failed: sourceMappingURL reference in "+r+". Disable source-map emission (including inline maps) before retrying.")
}c.size&&n.endsWith(".js")&&a++}}}(i);const n=await t.readFile(e.join(i,"index.html"),"utf8")
;if(!n.trim()||!a)throw new Error("Output verification failed: nonempty index.html and JavaScript assets are required.")
;let s=0;for(const o of n.matchAll(/<(script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)){
let a=o[2].split(/[?#]/)[0];if(/^(https?:|data:|\/\/)/.test(a))continue;a.startsWith(r)&&(a=a.slice(r.length))
;const n=e.resolve(i,"."+e.sep+decodeURIComponent(a.replace(/^\//,""))),c=e.relative(i,n)
;if(c.startsWith("..")||e.isAbsolute(c))throw new Error("HTML asset reference escapes the verified output.")
;const l=await t.stat(n);if(!l.isFile()||!l.size)throw new Error("Missing or empty HTML asset: "+a)
;"script"===o[1].toLowerCase()&&s++}
if(!s)throw new Error("Output verification failed: index.html must reference a generated local script.")}
export async function publishResult(r,n,s,c,l,u,p=!1,d,f="snapshot"){const m=p?s:await o(r.output,u),{integrity:w}=s
;if(m.integrity!==w)throw new Error("Staged product integrity changed after verification.");const h={schema:1,id:r.id,
target:n.id,outputFormat:n.outputFormat,verificationStatus:"verified",integrity:w,build_method:f,input_provenance:{
method:f},..."snapshot"===f?{inputs:c.id,snapshot:c}:{},createdAt:(new Date).toISOString(),product:"app"
},g=JSON.stringify(h,null,2)+"\n";await t.writeFile(e.join(r.staging,"result.json"),g,{flag:"wx"}),await a(r,h,g,l,m)
;const y=i("sha256").update(g).digest("hex");if(u?.throwIfAborted(),p)return{...h,location:r.staging,resultSha256:y}
;const v=e.join(r.tool,"output");if(await t.mkdir(v,{recursive:!0
}),await t.realpath(v)!==v)throw new Error("Result publication cannot use filesystem indirection.")
;const b=e.join(v,r.id);return u?.throwIfAborted(),await t.rename(r.staging,b),{...h,location:b,resultSha256:y}}
export async function discardResult(e){await t.rm(e.staging,{recursive:!0,force:!0})}
