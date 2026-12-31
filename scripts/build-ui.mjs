import {build} from 'esbuild'
import {writeFile} from 'node:fs/promises'
const output=await build({entryPoints:['ui/desk.js','ui/success.js'],outdir:'dist',entryNames:'sf3-[name]',chunkNames:'sf3-[hash]',splitting:true,bundle:true,format:'esm',minify:true,target:'es2022',metafile:true,legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'}})
await writeFile('scripts/ui-assets.json',JSON.stringify(Object.keys(output.metafile.outputs).map(s=>s.slice(5)),null,2))
await build({entryPoints:['ui/insights.js'],outfile:'dist/insights.js',bundle:true,minify:true,target:'es2022',legalComments:'inline'})
