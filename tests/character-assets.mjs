// Use disposable copies. No generated test artwork enters the live roster.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {cpSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {decodePng,encodePng} from '../data/rgba.mjs'

const root=mkdtempSync(join(tmpdir(),'bloodsport-atlas-'))
function run(dir,option,reason) {
  const args=['data/character-assets.mjs',...[option,dir].filter(Boolean)]
  const result=spawnSync(process.execPath,args,{encoding:'utf8'})
  if(reason) {
    assert.notEqual(result.status,0)
    assert.match(result.stderr,reason)
  } else assert.equal(result.status,0,result.stderr)
}
try {
  run(null,'--check')
  const packages=readdirSync('characters',{withFileTypes:true}).filter(d=>d.isDirectory()&&!d.name.startsWith('.'))
  for(const {name} of packages) {
    const dir=join(root,name)
    cpSync(join('characters',name),dir,{recursive:true})
    for(const file of ['sheet.png','portraits/selection.png'])rmSync(join(dir,file))
    run(dir)
    for(const file of ['sheet.png','portraits/selection.png'])
      assert.ok(readFileSync(join(dir,file)).equals(readFileSync(join('characters',name,file))),file)
  }
  const dir=join(root,'import')
  mkdirSync(dir)
  for(const file of ['sheet.png','moves.json','animation.json'])
    cpSync(join('characters/rei',file),join(dir,file))
  run(dir,'--scaffold')
  run(dir,'--init')
  run(dir,'--init',/refusing to overwrite/)
  const at=path=>join(dir,path)
  const read=file=>readFileSync(at(file))
  const cel='sprites/movement/neutral.png', extra='sprites/specials/neutral.png'
  writeFileSync(at(extra),read(cel))
  run(dir,'--check',/duplicate sprite/)
  rmSync(at(extra))
  const original=read(cel)
  rmSync(at(cel))
  run(dir,'--check',/missing sprite neutral/)
  writeFileSync(at(cel),read('portraits/selection.png'))
  run(dir,'--check',/wrong dimensions/)
  const mapping=JSON.parse(read('animation.json'))
  const [left,top]=mapping.cuts.neutral
  const [x,y]=mapping.portrait
  const neutral=decodePng(original,cel)
  const offset=((y-top)*neutral.width+x-left)*4
  // One changed source byte must reach both outputs and leave the master intact.
  neutral.pixels[offset]^=1
  writeFileSync(at(cel),encodePng(neutral))
  run(dir,'--check',/stale sheet/)
  const source=read('source/model-sheet/original.png')
  assert.ok(source.equals(read('sheet.png')))
  run(dir)
  const result=decodePng(read('sheet.png'),'atlas')
  const expected=decodePng(source,'master')
  expected.pixels[(y*expected.width+x)*4]^=1
  assert.ok(expected.pixels.equals(result.pixels))
  assert.equal(decodePng(read('portraits/selection.png'),'portrait').pixels[0],neutral.pixels[offset])
  assert.ok(source.equals(read('source/model-sheet/original.png')))
  writeFileSync(at(cel),original)
  run(dir)
  assert.ok(source.equals(read('sheet.png')))
  const rise='sprites/specials/rise.png'
  const overlap=decodePng(read(rise),rise)
  overlap.pixels[0]^=1
  writeFileSync(at(rise),encodePng(overlap))
  run(dir,'--check',/conflicting overlap/)
  console.log(packages.length,'package rebuilds, import, conflicts, stale outputs and one-byte round trip passed')
} finally {
  rmSync(root,{recursive:true,force:true})
}
