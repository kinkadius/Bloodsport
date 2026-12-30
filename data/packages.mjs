// Only package-relative, regular files enter the standalone offline build.
import {discover,local} from './books.mjs'
import {validatePng} from './rgba.mjs'

export function bundle(base=new URL('../characters/',import.meta.url)) {
  const {roster,kitIds,records,books}=discover(base)
  const images=roster.map(fighter=>{
    const {id,book}=fighter, folder=new URL(id+'/',base)
    const sheet=local(folder,'sheet.png')
    const check=(ok,what)=>{if(!ok)throw Error(id+': invalid '+what)}
    const {width,height}=validatePng(sheet,check)
    const animation=JSON.parse(local(folder,'animation.json'))
    const {lighting,scale,cuts,poses,portrait,states,walk,afterimages,slashes}=animation
    check(['prelit','blood'].includes(lighting) && Number.isFinite(scale) && scale>0,'sheet settings')
    function crop(key,rect,n){
      check(Array.isArray(rect) && rect.length===n && rect.every(Number.isSafeInteger),key)
      const [x,y,w,h]=rect
      check(x>=0 && y>=0 && w>0 && h>0 && x+w<=width && y+h<=height,key+' bounds')
    }
    crop('portrait',portrait,4)
    for(const [key,cut] of Object.entries(cuts))crop(key,cut,6)
    check(Array.isArray(poses) && poses.length===12 && Array.isArray(walk) &&
      states && Array.isArray(afterimages) && Array.isArray(slashes),'animation mapping')
    const moves=books[book-1].moves
    for(const cel of [...poses,...walk,...Object.values(states),...moves.flatMap(m=>m.cues.map(c=>c.cel))])
      check(typeof cel==='string' && Object.hasOwn(cuts,cel),'cel '+cel)
    for(const m of moves)for(const c of m.cues)if(c.pose!==undefined)
      check(poses[c.pose]===c.cel,'pose mapping '+m.id)
    const codes=new Set(moves.map(m=>m.mechanics?.code).filter(Boolean))
    check(afterimages.every(code=>codes.has(code)),'afterimage')
    for(const fx of slashes)check(fx && codes.has(fx.attack) && Number.isInteger(fx.pose) &&
      poses[fx.pose] && Number.isFinite(fx.y) && Number.isFinite(fx.end) &&
      Number.isFinite(fx.radius) && fx.radius>0,'slash effect')
    fighter.animation=animation
    return 'data:image/png;base64,'+sheet.toString('base64')
  })
  return {images,roster,kitIds,records}
}
