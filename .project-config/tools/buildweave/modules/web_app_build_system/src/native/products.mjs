import e from"node:fs/promises";import{createHash as t}from"node:crypto";import r from"node:path"
;const n=e=>t("sha256").update(e).digest("hex")
;export async function verifyPortableExecutable(t,{installer:r=!1,nsis:i=r}={}){const o=await e.lstat(t)
;if(!o.isFile()||o.isSymbolicLink()||o.size<512)throw new Error("Missing, empty or indirect Windows product: "+t)
;const a=await e.readFile(t);if(23117!==a.readUInt16LE(0))throw new Error("Windows product has no MZ header: "+t)
;const s=a.readUInt32LE(60)
;if(s<64||s+26>a.length||17744!==a.readUInt32LE(s))throw new Error("Windows product has no valid PE header: "+t)
;const d=a.readUInt16LE(s+4),l=a.readUInt16LE(s+20),c=a.readUInt16LE(s+22),u=a.readUInt16LE(s+24)
;if(l<96||s+24+l>a.length||!(2&c)||8192&c||(r?![332,34404].includes(d):34404!==d)||(34404===d?523!==u:267!==u))throw new Error("Windows product has the wrong executable target/shape: "+t)
;if(i&&!a.includes(Buffer.from("NullsoftInst")))throw new Error("Installer is not an NSIS product: "+t);return{
bytes:a.length,sha256:n(a),machine:d}}export async function verifyProducts(t,n){
if(!("windows-tauri"===n.target&&n.identifier&&n.version&&n.binary&&n.productName))throw new Error("Native product identity is incomplete.")
;const i=(await e.readdir(t)).sort(),o=n.binary+".exe",a=i.filter(e=>e===`${n.productName}_${n.version}_x64-setup.exe`)
;if(1!==a.length||!i.includes(o)||i.some(e=>![o,a[0]].includes(e)))throw new Error("Expected exactly one target executable and one versioned x64 NSIS installer.")
;const s=await verifyPortableExecutable(r.join(t,o)),d=await verifyPortableExecutable(r.join(t,a[0]),{installer:!0}),l={
schema:1,...n,products:{executable:{name:o,...s},installer:{name:a[0],...d}}}
;await e.writeFile(r.join(t,"products.json"),JSON.stringify(l,null,2)+"\n",{flag:"wx"})}
