import o from"node:fs/promises";import e from"node:path";export async function executable(n){
const s=[...(process.env.PATH||"").split(e.delimiter)]
;process.env.CARGO_HOME&&s.push(e.join(process.env.CARGO_HOME,"bin")),
process.env.USERPROFILE&&s.push(e.join(process.env.USERPROFILE,".cargo/bin"));for(const r of s){
const s=e.join(r,n+("win32"===process.platform?".exe":""));try{if((await o.stat(s)).isFile())return s}catch{}}
return null}export{runCommand as command}from"../command.mjs";
