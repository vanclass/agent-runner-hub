import t from"node:fs/promises";import e from"node:path";import{createHash as i,randomUUID as r}from"node:crypto"
;import{treeHash as o}from"./project.mjs"
;import{productInventory as a,writeReleaseEvidence as n}from"./release-evidence.mjs"
;export async function beginResult(i,o){if(await t.mkdir(i,{recursive:!0
}),await t.realpath(i)!==e.resolve(i))throw new Error("Build System local state must be a plain tool-owned directory.")
;const a=r(),n=e.dirname(e.resolve(i)),s=o??e.join(n,"temp","staging");if(await t.mkdir(s,{recursive:!0}),
await t.realpath(s)!==s)throw new Error("Result staging cannot use filesystem indirection.");const c=e.join(s,a)
;return await t.mkdir(c),{id:a,staging:c,output:e.join(c,"app"),local:i,tool:n}}
export async function verifyOutput(i,r="/",a="ViteVanillaTS"){let n=0;await async function r(o){
for(const a of await t.readdir(o)){const s=e.join(o,a),c=await t.lstat(s)
;if(c.isSymbolicLink())throw new Error("Build products cannot contain filesystem indirection.")
;if(c.isDirectory())await r(s);else if(c.isFile()){const r=e.relative(i,s)
;if(/\.(?:[cm]?js|css)\.map$/i.test(a))throw new Error("Output verification failed: source-map artifact "+r+". Disable Vite build.sourcemap and remove generated source maps before retrying.")
;if(/\.(?:[cm]?js|css)$/i.test(a)){const e=await t.readFile(s,"utf8")
;if(/(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL\s*=/.test(e))throw new Error("Output verification failed: sourceMappingURL reference in "+r+". Disable source-map emission (including inline maps) before retrying.")
}c.size&&a.endsWith(".js")&&n++}}}(i);const s=await t.readFile(e.join(i,"index.html"),"utf8")
;if(!s.trim()||!n)throw new Error("Output verification failed: nonempty index.html and JavaScript assets are required.")
;let c=0;for(const o of s.matchAll(/<(script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)){
let a=o[2].split(/[?#]/)[0];if(/^(https?:|data:|\/\/)/.test(a))continue;a.startsWith(r)&&(a=a.slice(r.length))
;const n=e.resolve(i,"."+e.sep+decodeURIComponent(a.replace(/^\//,""))),s=e.relative(i,n)
;if(s.startsWith("..")||e.isAbsolute(s))throw new Error("HTML asset reference escapes the verified output.")
;const l=await t.stat(n);if(!l.isFile()||!l.size)throw new Error("Missing or empty HTML asset: "+a)
;"script"===o[1].toLowerCase()&&c++}
if(!c)throw new Error("Output verification failed: index.html must reference a generated local script.");return o(i)}
export async function publishResult(r,o,s,c,l,u,p=!1,f){const d=await a(r.output,u)
;if(d.integrity!==s)throw new Error("Staged product integrity changed after verification.");const m={schema:1,id:r.id,
target:o.id,outputFormat:o.outputFormat,verificationStatus:"verified",integrity:s,inputs:c.id,snapshot:c,
createdAt:(new Date).toISOString(),product:"app"},w=JSON.stringify(m,null,2)+"\n"
;await t.writeFile(e.join(r.staging,"result.json"),w,{flag:"wx"}),await n(r,m,w,l,d)
;const h=i("sha256").update(w).digest("hex");if(u?.throwIfAborted(),p)return{...m,location:r.staging,resultSha256:h}
;const g=e.join(r.tool,"output");if(await t.mkdir(g,{recursive:!0
}),await t.realpath(g)!==g)throw new Error("Result publication cannot use filesystem indirection.")
;const y=e.join(g,r.id);return u?.throwIfAborted(),await t.rename(r.staging,y),{...m,location:y,resultSha256:h}}
export async function discardResult(e){await t.rm(e.staging,{recursive:!0,force:!0})}
