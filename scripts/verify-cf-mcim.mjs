// Runs real production download services against one small public JEI file.
import { build } from 'esbuild'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = fileURLToPath(new URL('../', import.meta.url)),
  work = path.join(root, '.local', 'cf-mcim-' + Date.now())
await fs.mkdir(work, { recursive: true })
const main = String.raw`
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { curseforgeFile, curseforgeDownloadSources } from './src/main/curseforge'
import { curseforgeKey } from './src/main/curseforgeKey'
import { Content } from './src/main/content'
import { Store } from './src/main/storage'
import { Instances } from './src/main/instances'
import { createZip } from './src/main/archive'
import { CatalogCache } from './src/main/network'
import { verifiedDownload as mokoDownload } from './src/main/vendor/modmind/downloadService'
import { verifiedDownload as modmindDownload } from '../modmind/src/main/downloadService'
import { fetchJsonWithRetry } from '../modmind/src/main/networkRequest'
async function main() {
const work = process.argv[2], signal = AbortSignal.timeout(90000), project = 238222, file = 3040523
const metadata = await curseforgeFile(project, file, false, signal)
const expected = metadata.hashes.find((hash) => hash.algo === 1).value
const store = new Store(path.join(work, 'data')); await store.init()
const instance = await new Instances(store).create('CF 下载实测', '1.12.2')
const source = path.join(work, 'pack'); await fs.mkdir(source)
await fs.writeFile(path.join(source, 'manifest.json'), JSON.stringify({files:[{projectID:project,fileID:file}],overrides:'overrides'}))
await fs.mkdir(path.join(source, 'overrides/config'), {recursive:true})
await fs.writeFile(path.join(source, 'overrides/config/moko-qa.txt'), 'small pack fixture')
const pack = path.join(work, 'test.zip'); await createZip(source,pack)
const attempts = []
const original = mokoDownload.download.bind(mokoDownload)
mokoDownload.download = (request) => original({...request, retriesPerSource:1, timeoutMs:20000, trackActivity:false,
  onAttempt:({source})=>attempts.push({id:source.id,url:source.url})})
await new Content(store, new CatalogCache(store.root), curseforgeKey).importCurseForge(pack,instance.id,{signal,report:()=>{}})
const installed = await store.gameFile(instance.id, 'mods/' + metadata.fileName)
const sha = async(file)=>createHash('sha1').update(await fs.readFile(file)).digest('hex')
if (await sha(installed)!==expected) throw new Error('Installed CF file hash mismatch')
if (await fs.readFile(await store.gameFile(instance.id,'config/moko-qa.txt'),'utf8')!=='small pack fixture') throw new Error('Overrides missing')
const mmMetadata = await fetchJsonWithRetry('https://api.curseforge.com/v1/mods/'+project+'/files/'+file,{headers:{'x-api-key':curseforgeKey()},signal})
if(mmMetadata.data.id!==file)throw new Error('ModMind metadata mismatch')
const mm = await modmindDownload.download({
 sources:[{id:'curseforge',label:'CurseForge',url:metadata.downloadUrl,headers:{'x-api-key':curseforgeKey()}}],
 destination:path.join(work,'modmind-'+metadata.fileName), expectedHash:{algorithm:'sha1',value:expected},
 maxBytes:metadata.fileLength, retriesPerSource:1, timeoutMs:20000,signal,trackActivity:false
})
const result={status:'passed',at:new Date().toISOString(),project,file,name:metadata.fileName,bytes:metadata.fileLength,sha1:expected,
 moko:{productionPackImport:true,attempts,overrides:true,sha1:await sha(installed)},
 modmind:{source:mm.source.url,bytes:mm.bytes,hash:mm.hash,attempts:mm.attempts},
 mirrorHasKey:curseforgeDownloadSources(metadata.downloadUrl,false).some(s=>s.id==='mcim'&&Boolean(s.headers?.['x-api-key']))}
await fs.mkdir('docs/verification/cf-mcim',{recursive:true})
await fs.writeFile('docs/verification/cf-mcim/result.json',JSON.stringify(result,null,2)+'\n')
console.log(JSON.stringify(result)); process.exit(0)
}
main().catch(error=>{console.error(error.message);process.exit(1)})
`
const output = path.join(work, 'probe.cjs')
await build({
  stdin: { contents: main, resolveDir: root, loader: 'ts' },
  outfile: output,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external'
})
const result = spawnSync(process.execPath, [output, work], { cwd: root, stdio: 'inherit', timeout: 120000 })
process.exitCode = result.status ?? 1
