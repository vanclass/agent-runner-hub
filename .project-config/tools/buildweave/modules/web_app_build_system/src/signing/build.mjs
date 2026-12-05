import t from"node:fs/promises";import i from"node:path";import{command as e}from"../native/process.mjs"
;import{verifyPortableExecutable as r}from"../native/products.mjs"
;import{certificates as a,requireCertificate as n,signingSelection as o,windowsEvidence as s}from"./certificates.mjs"
;export async function resolveSigning(t,i,r){const c=o(i);if(!c)return null
;const p=n(await a(t,r),c),l=await s("Tools",t,r);for(const[i,a]of[[l.signtool,["sign","/?"]],[l.extractor,["i"]]]){
const n=await e(i,a,t,r);if(0!==n.code)throw new Error("Signing capability is unavailable: "+i+". "+n.output)
;if(i===l.extractor&&!/\bnsis\b/i.test(n.stdout||""))throw new Error("7-Zip has no NSIS extraction capability. Install its matching 7z.dll alongside 7z.exe, or select a complete 7-Zip installation.")
}return{...c,certificate:p,...l}}export function signingOverride(t){return{certificateThumbprint:t?.thumbprint||null,
digestAlgorithm:"sha256",timestampUrl:t?.timestampUrl||null,tsp:Boolean(t),signCommand:null}}
export async function verifySignature(t,e,r){const a=await s("Verify",i.dirname(t),r,{file:t})
;if(a.thumbprint!==e.thumbprint||a.subject!==e.certificate.subject||"verified"!==a.cryptographicSignature||"sha256-verified"!==a.peDigest||"rfc3161-sha256-verified"!==a.timestamp||!Number.isFinite(Date.parse(a.timestampTime)))throw new Error("Signature, signer identity or RFC 3161 timestamp mismatch: "+i.basename(t))
;return a}export async function signProducts(a,n,o,s,c,p){
const l=i.join(a,o),m=await e(n.signtool,["sign","/s","My","/sha1",n.thumbprint,"/fd","sha256","/tr",n.timestampUrl,"/td","sha256",l],a,c)
;if(0!==m.code)throw new Error("Application signing/timestamp failed: "+m.output+". No unsigned fallback.")
;const u=await verifySignature(l,n,c),f=await verifySignature(i.join(a,s),n,c),d=i.join(p,"signed-payload")
;await t.mkdir(d);const g=await e(n.extractor,["x","-y","-o"+d,i.join(a,s)],p,c)
;if(0!==g.code)throw new Error("Signed NSIS payload extraction failed: "+g.output);const w=[]
;if(await async function e(r){for(const a of await t.readdir(r,{withFileTypes:!0})){const t=i.join(r,a.name)
;if(a.isSymbolicLink())throw new Error("Indirect installer payload is unsupported.")
;a.isDirectory()?await e(t):a.isFile()&&a.name.toLowerCase()===o.toLowerCase()&&w.push(t)}}(d),
1!==w.length)throw new Error("Expected exactly one signed application in the NSIS payload.")
;const h=await verifySignature(w[0],n,c),y=await r(w[0]);return{status:"signed-verified",certificate:n.certificate,
timestampUrl:n.timestampUrl,publicCaTrust:"not-verified",executable:u,installer:f,embeddedApplication:{...h,...y}}}
