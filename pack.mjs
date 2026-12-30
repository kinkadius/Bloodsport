import {readFileSync as read, writeFileSync as write} from 'node:fs'
import {createHash} from 'node:crypto'
import {bundle} from './data/packages.mjs'
const {records,kitIds,roster,images}=bundle()
const data = file => read(file).toString('base64')
// Match, Fighter and Probe are flat @repr(C) records of i32 words.
const defs = ['lib','inspect'].map(k=>read('engine/'+k+'.blood','utf8')).join('\n')
function fields(name) {
  const body=defs.split('pub struct '+name+' {')[1].split('}')[0]
  return body.trim().split('\n').map(line=>{
    const [,field,kind]=line.match(/^\s*(\w+): (i32|Fighter)\b/)
    return [field,kind]
  })
}
const fighter=fields('Fighter').map(([key])=>key)
const digest=value=>createHash('sha256').update(value).digest('hex')
const binary=read('.tools/game.wasm')
const versions={
  build:digest(binary),
  rules:'bloodsport-54-v1',
  data:digest(JSON.stringify({kitIds,records,roster:roster.map(({animation,...kit})=>kit)}))
}
const payload = {
  versions,
  records, kitIds, roster, probe:fields('Probe').map(([key])=>key),
  fighter, match:fields('Match'),
  wasm: binary.toString('base64'),
  images: ['data:image/png;base64,'+data('assets/rooftop.png'),...images],
}
const html = read('src/index.html','utf8')
  .replace('/*STYLE*/', () => ['style','dummy','arts'].map(k=>read('src/'+k+'.css','utf8')).join('\n'))
  .replace('/*GAME*/', () => 'const payload = '+JSON.stringify(payload).replaceAll('<','\\u003c')+';\n'+
    ['art','hud','input','bindings','readout','practice','snapshots','dummy','select','events','rollback','feedback','play'].map(k=>read('src/'+k+'.js','utf8')).join('\n'))
write('Bloodsport.html', html)
