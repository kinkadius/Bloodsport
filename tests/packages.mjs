// Exercise discovery under a temporary package root, outside the production roster.
import assert from 'node:assert/strict'
import {cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, existsSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {bundle} from '../data/packages.mjs'
import {discover} from '../data/books.mjs'

const original=discover()
assert.deepEqual(original.roster.map(p=>p.id).slice(0,4),['jin','rei','sluice','wick'])
const temp=mkdtempSync(resolve('.tools/packages-'))
const root=pathToFileURL(temp+'/')
function copy(id) {
  const dir=join(temp,id)
  cpSync('characters/sluice',dir,{recursive:true})
  const manifest={version:1,id,playable:true,artStatus:'candidate',trial:'↓ + MK'}
  const moves=JSON.parse(readFileSync(dir+'/moves.json','utf8').replaceAll('sluice',id))
  moves.fighters[0].name='Rill'
  moves.moves[1].outcomes.damage=71
  writeFileSync(dir+'/moves.json',JSON.stringify(moves))
  writeFileSync(dir+'/manifest.json',JSON.stringify(manifest))
}
try {
  cpSync('characters',temp,{recursive:true})
  copy('rill')
  const result=bundle(root)
  assert.equal(result.roster.length,original.roster.length+1)
  assert.equal(result.roster.at(-1).id,'rill')
  assert.equal(result.records.find(m=>m?.id==='rill.heel_brake').outcomes.damage,71)
  assert.deepEqual(discover(root).roster.slice(0,-1),original.roster)
  // Optional isolated build fixture. Leave the production roster untouched.
  if(process.argv[2]==='--stage'){
    const path=resolve(process.argv[3])
    assert.ok(path.startsWith(resolve('.tools')+'/') && !existsSync(path))
    mkdirSync(path,{recursive:true})
    cpSync(temp,path+'/characters',{recursive:true})
    for(const entry of ['data','src','pack.mjs','build.sh','assets/rooftop.png'])
      cpSync(entry,path+'/'+entry,{recursive:true})
    cpSync('engine',path+'/engine',{recursive:true,filter:p=>!p.includes('/.')})
  }
  function invalid(file,edit,pattern) {
    const path=join(temp,'rill',file+'.json')
    const text=readFileSync(path,'utf8'), value=JSON.parse(text)
    edit(value)
    writeFileSync(path,JSON.stringify(value))
    assert.throws(()=>bundle(root),pattern)
    writeFileSync(path,text)
  }
  invalid('manifest',m=>m.slot=0,/Duplicate roster slot/)
  invalid('manifest',m=>m.id='jin',/Duplicate fighter|Invalid manifest/)
  invalid('moves',m=>m.moves[1].id=m.moves[0].id,/duplicate id/)
  invalid('moves',m=>m.moves[1].phases[1].from++,/phase|timeline|contiguous/)
  invalid('moves',m=>m.moves[1].cancels[0].target='rill.absent',/target/)
  invalid('animation',a=>a.poses[1]='missing',/invalid cel/)
  invalid('animation',a=>a.portrait[2]=999999,/bounds/)
  invalid('moves',m=>m.moves[0].cues[0].cel='missing',/invalid cel/)
  invalid('animation',a=>a.slashes=[null],/slash effect/)
  const png=join(temp,'rill','sheet.png')
  const bytes=readFileSync(png)
  bytes[bytes.indexOf('IDAT')+24]^=1
  writeFileSync(png,bytes)
  assert.throws(()=>bundle(root),/PNG chunk/)
  bytes[bytes.indexOf('IDAT')+24]^=1
  writeFileSync(png,bytes)
  const file=join(temp,'rill','manifest.json')
  writeFileSync(file,JSON.stringify({version:1,id:'rill',playable:false,artStatus:'approved'}))
  assert.equal(bundle(root).roster.at(-1).playable,false)
  rmSync(join(temp,'rill','sheet.png'))
  assert.throws(()=>bundle(root),/sheet.png/)
  console.log('Standalone fifth package, independent availability, deterministic roster and 11 invalid package checks passed')
} finally { rmSync(temp,{recursive:true,force:true}) }
