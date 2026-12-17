import {mkdir,readFile,writeFile,rename,cp} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const base='https://s3.twcstorage.ru/bip-news-files/schedule/'
async function download(key){
  const res=await fetch(base+key,{signal:AbortSignal.timeout(120000)})
  if(!res.ok)throw Error(key+' HTTP '+res.status)
  return Buffer.from(await res.arrayBuffer())
}
const json=await download('current.json')
const {settings,version}=JSON.parse(json)
if(!version||!settings.profiles.length||!settings.sounds.length)throw Error('Empty schedule')
await mkdir('dist/data/sounds',{recursive:true})
await cp('site','dist',{recursive:true})
const digest=b=>createHash('sha256').update(b).digest('hex')
await Promise.all(settings.sounds.map(async ({objectKey:key})=>{
  if(!/^sounds\/[a-f0-9]{64}\.(mp3|wav|ogg|m4a|flac|audio)$/.test(key))throw Error('Invalid key')
  const file='dist/data/'+key, hash=key.slice(7,71)
  if(digest(await readFile(file).catch(()=>''))===hash)return
  const bytes=await download(key)
  if(digest(bytes)!==hash)throw Error('Invalid checksum '+key)
  await writeFile(file,bytes)
  console.log(key,bytes.length)
}))
await writeFile('snapshot.tmp',json)
await rename('snapshot.tmp','dist/data/current.json')
console.log(version,settings.sounds.length)
