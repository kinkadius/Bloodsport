// The animation cuts fix the layout. Cels are the editable pixel source.
// Keep the original sheet for unused margins and its embedded provenance.
import {readFileSync,writeFileSync,mkdirSync,lstatSync,readdirSync,renameSync} from 'node:fs'
import {basename,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {decodePng,encodePng} from './rgba.mjs'

const groups=['movement','normals','specials','supers','reactions']
const folders=['source','source/concepts','source/references','source/model-sheet',
  'source/animations','sprites',...groups.map(g=>'sprites/'+g),'portraits','sounds']
const model='source/model-sheet/original.png', portrait='portraits/selection.png'
const stat=file=>lstatSync(file,{throwIfNoEntry:false})

function crop(image,[x,y,width,height]) {
  const pixels=Buffer.alloc(width*height*4)
  for(let row=0;row<height;row++) {
    const start=((y+row)*image.width+x)*4
    image.pixels.copy(pixels,row*width*4,start,start+width*4)
  }
  return {width,height,pixels}
}

// Group shared cels once. Artists can move a PNG between groups later.
function groupFor(key,animation,moves) {
  if(['neutral','step','jump','crouch','dash','retreat'].includes(key) ||
     animation.walk.includes(key) || [animation.states.dash,animation.states.retreat].includes(key))
    return 'movement'
  if(['guard','reel'].includes(key) || Object.values(animation.states).includes(key))
    return 'reactions'
  const uses=moves.filter(m=>m.cues.some(c=>c.cel===key))
  if(uses.some(m=>!m.mechanics?.super && !/^(236|214|623)/.test(m.input.command)))return 'normals'
  if(uses.some(m=>!m.mechanics?.super))return 'specials'
  return uses.length?'supers':'normals'
}

function processPackage(dir,mode) {
  function check(ok,detail) {
    if(!ok)throw Error(basename(dir)+': '+detail)
  }
  function read(file) {
    const path=join(dir,file)
    check(stat(path)?.isFile(),'expected regular file '+file)
    return readFileSync(path)
  }
  const init=mode==='--init', scaffold=mode==='--scaffold'
  check(stat(dir)?.isDirectory(),'expected a package directory')
  for(const name of folders) {
    const path=join(dir,name)
    if((init || scaffold) && !stat(path))mkdirSync(path)
    check(stat(path)?.isDirectory(),'missing or unsafe directory '+name)
  }
  function keepEmpty() {
    for(const name of folders)if(!readdirSync(join(dir,name)).length)
      writeFileSync(join(dir,name,'.gitkeep'),'',{flag:'wx'})
  }
  if(scaffold)return keepEmpty()
  const animation=JSON.parse(read('animation.json'))
  const entries=Object.entries(animation.cuts)
  const original=read(init?'sheet.png':model)
  const sheet=decodePng(original,model)
  function bounds(key,rect,n) {
    check(Array.isArray(rect) && rect.length===n && rect.every(Number.isSafeInteger),'invalid '+key)
    const [x,y,w,h]=rect
    check(x>=0 && y>=0 && w>0 && h>0 && x+w<=sheet.width && y+h<=sheet.height,key+' out of bounds')
  }
  bounds('portrait',animation.portrait,4)
  check(entries.length,'no cuts')
  for(const [key,rect] of entries) {
    check(/^[a-zA-Z0-9_-]+$/.test(key),'invalid cel name '+key)
    bounds(key,rect,6)
  }
  const files=new Map()
  for(const group of groups)for(const name of readdirSync(join(dir,'sprites',group))) {
    if(!/\.png$/i.test(name))continue
    const key=name.slice(0,-4)
    check(name===key+'.png' && Object.hasOwn(animation.cuts,key),'unmapped sprite '+name)
    check(!files.has(key),'duplicate sprite '+key)
    files.set(key,'sprites/'+group+'/'+name)
  }
  if(init) {
    check(!stat(join(dir,model)) && !files.size && !stat(join(dir,portrait)),
      'source assets already exist, refusing to overwrite')
    const {moves}=JSON.parse(read('moves.json'))
    const create=(name,bytes)=>writeFileSync(join(dir,name),bytes,{flag:'wx'})
    create(model,original)
    for(const [key,rect] of entries) {
      const group=groupFor(key,animation,moves)
      create('sprites/'+group+'/'+key+'.png',encodePng(crop(sheet,rect)))
    }
    create(portrait,encodePng(crop(sheet,animation.portrait)))
    keepEmpty()
    return processPackage(dir,'--check')
  }

  // Reconstruct every registered region, even if an existing atlas is present.
  const pixels=Buffer.from(sheet.pixels), claimed=new Uint8Array(sheet.width*sheet.height)
  for(const [key,[x,y,w,h]] of entries) {
    check(files.has(key),'missing sprite '+key)
    const cel=decodePng(read(files.get(key)),key)
    check(cel.width===w && cel.height===h,'wrong dimensions for '+key)
    for(let row=0;row<h;row++) {
      const dst=(y+row)*sheet.width+x, start=row*w*4
      // Rei has two cuts sharing a three-row strip. Never resolve a conflict
      // by whichever file happened to be read last.
      for(let i=dst;i<dst+w;i++)if(claimed[i]) {
        check(pixels.readUInt32LE(i*4)===cel.pixels.readUInt32LE(start+(i-dst)*4),
          'conflicting overlap at '+key)
      }
      claimed.fill(1,dst,dst+w)
      cel.pixels.copy(pixels,dst*4,start,start+w*4)
    }
  }
  const atlas={...sheet,pixels}
  const outputs=[
    ['sheet.png',pixels.equals(sheet.pixels)?original:encodePng(atlas)],
    [portrait,encodePng(crop(atlas,animation.portrait))]
  ]
  for(const [name,bytes] of outputs) {
    const path=join(dir,name)
    if(stat(path) && read(name).equals(bytes))continue
    check(mode!=='--check','missing or stale '+name)
    const tmp=path+'.'+process.pid+'.tmp'
    writeFileSync(tmp,bytes,{flag:'wx'})
    renameSync(tmp,path)
  }
  console.log(basename(dir),entries.length,'cels, atlas and portrait verified')
}

const [option,...args]=process.argv.slice(2)
const mode=option?.startsWith('--')?option:'build'
const target=mode==='build'?option:args.shift()
if(!['build','--scaffold','--init','--check'].includes(mode) || args.length || (['--init','--scaffold'].includes(mode) && !target))
  throw Error('Usage: node data/character-assets.mjs [--scaffold|--init|--check] [package-directory]')
if(target)processPackage(resolve(target),mode)
else {
  const root=fileURLToPath(new URL('../characters/',import.meta.url))
  for(const d of readdirSync(root,{withFileTypes:true}))
    if(d.isDirectory() && !d.name.startsWith('.'))processPackage(join(root,d.name),mode)
}
