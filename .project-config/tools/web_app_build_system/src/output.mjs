import t from"node:fs/promises";import e from"node:path";import{randomUUID as i}from"node:crypto"
;import{treeHash as r}from"./project.mjs";import{writeReleaseEvidence as o}from"./release-evidence.mjs"
;export async function beginResult(r){if(await t.mkdir(r,{recursive:!0
}),await t.realpath(r)!==e.resolve(r))throw new Error("Build System local state must be a plain tool-owned directory.")
;const o=i(),a=e.dirname(e.resolve(r)),n=e.join(a,"temp","staging");if(await t.mkdir(n,{recursive:!0}),
await t.realpath(n)!==n)throw new Error("Result staging cannot use filesystem indirection.");const s=e.join(n,o)
;return await t.mkdir(s),{id:o,staging:s,output:e.join(s,"app"),local:r,tool:a}}
export async function verifyOutput(i,o="/",a="ViteVanillaTS"){let n=0;await async function r(o){
for(const a of await t.readdir(o)){const s=e.join(o,a),c=await t.lstat(s)
;if(c.isSymbolicLink())throw new Error("Build products cannot contain filesystem indirection.")
;if(c.isDirectory())await r(s);else if(c.isFile()){const r=e.relative(i,s)
;if(/\.(?:[cm]?js|css)\.map$/i.test(a))throw new Error("Output verification failed: source-map artifact "+r+". Disable Vite build.sourcemap and remove generated source maps before retrying.")
;if(/\.(?:[cm]?js|css)$/i.test(a)){const e=await t.readFile(s,"utf8")
;if(/(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL\s*=/.test(e))throw new Error("Output verification failed: sourceMappingURL reference in "+r+". Disable source-map emission (including inline maps) before retrying.")
}c.size&&a.endsWith(".js")&&n++}}}(i);const s=await t.readFile(e.join(i,"index.html"),"utf8")
;if(!s.trim()||!n)throw new Error("Output verification failed: nonempty index.html and JavaScript assets are required.")
;let c=0;for(const r of s.matchAll(/<(script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)){
let a=r[2].split(/[?#]/)[0];if(/^(https?:|data:|\/\/)/.test(a))continue;a.startsWith(o)&&(a=a.slice(o.length))
;const n=e.resolve(i,"."+e.sep+decodeURIComponent(a.replace(/^\//,""))),s=e.relative(i,n)
;if(s.startsWith("..")||e.isAbsolute(s))throw new Error("HTML asset reference escapes the verified output.")
;const u=await t.stat(n);if(!u.isFile()||!u.size)throw new Error("Missing or empty HTML asset: "+a)
;"script"===r[1].toLowerCase()&&c++}
if(!c)throw new Error("Output verification failed: index.html must reference a generated local script.");return r(i)}
export async function publishResult(i,r,a,n,s){const c={schema:1,id:i.id,target:r.id,outputFormat:r.outputFormat,
verificationStatus:"verified",integrity:a,inputs:n,createdAt:(new Date).toISOString(),product:"app"
},u=JSON.stringify(c,null,2)+"\n";await t.writeFile(e.join(i.staging,"result.json"),u,{flag:"wx"}),await o(i,c,u,s)
;const l=e.join(i.tool,"output");if(await t.mkdir(l,{recursive:!0
}),await t.realpath(l)!==l)throw new Error("Result publication cannot use filesystem indirection.")
;const p=e.join(l,i.id);return await t.rename(i.staging,p),{...c,location:p}}export async function discardResult(i){
const r=e.join(i.staging,"previous-output");if(await t.lstat(r).then(()=>!0,t=>{if("ENOENT"===t.code)return!1;throw t
}))throw new Error("Prior project output could not be restored and is preserved at "+r+". Restore that exact output before retrying; this attempt was not published.")
;await t.rm(i.staging,{recursive:!0,force:!0})}
