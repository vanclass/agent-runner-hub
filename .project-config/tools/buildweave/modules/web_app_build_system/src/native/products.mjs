import e from"node:fs/promises";import{createHash as r}from"node:crypto";import t from"node:path"
;import{treeHash as n}from"../project.mjs";const o=e=>r("sha256").update(e).digest("hex")
;export async function verifyPortableExecutable(r,{installer:t=!1,nsis:n=t}={}){const i=await e.lstat(r)
;if(!i.isFile()||i.isSymbolicLink()||i.size<512)throw new Error("Missing, empty or indirect Windows product: "+r)
;const a=await e.readFile(r);if(23117!==a.readUInt16LE(0))throw new Error("Windows product has no MZ header: "+r)
;const s=a.readUInt32LE(60)
;if(s<64||s+26>a.length||17744!==a.readUInt32LE(s))throw new Error("Windows product has no valid PE header: "+r)
;const d=a.readUInt16LE(s+4),c=a.readUInt16LE(s+20),l=a.readUInt16LE(s+22),u=a.readUInt16LE(s+24)
;if(c<96||s+24+c>a.length||!(2&l)||8192&l||(t?![332,34404].includes(d):34404!==d)||(34404===d?523!==u:267!==u))throw new Error("Windows product has the wrong executable target/shape: "+r)
;if(n&&!a.includes(Buffer.from("NullsoftInst")))throw new Error("Installer is not an NSIS product: "+r);return{
bytes:a.length,sha256:o(a),machine:d}}export async function verifyProducts(r,o){
if(!("windows-tauri"===o.target&&o.identifier&&o.version&&o.binary&&o.productName))throw new Error("Native product identity is incomplete.")
;const i=(await e.readdir(r)).sort(),a=o.binary+".exe",s=i.filter(e=>e===`${o.productName}_${o.version}_x64-setup.exe`)
;if(1!==s.length||!i.includes(a)||i.some(e=>![a,s[0]].includes(e)))throw new Error("Expected exactly one target executable and one versioned x64 NSIS installer.")
;const d=await verifyPortableExecutable(t.join(r,a)),c=await verifyPortableExecutable(t.join(r,s[0]),{installer:!0}),l={
schema:1,...o,products:{executable:{name:a,...d},installer:{name:s[0],...c}}}
;return await e.writeFile(t.join(r,"products.json"),JSON.stringify(l,null,2)+"\n",{flag:"wx"}),n(r)}
