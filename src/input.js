// Match inputs are absolute. Device codes, menu actions and device profiles
// stay here, outside Blood and the recorded input stream.
const actions=['Left','Down','Right','Jump','LP','MP','HP','LK','MK','HK','Start','Pause']
const startBit=1<<16, pauseBit=1<<17
const actionBits=[1,8,2,4,16,2048,4096,32,8192,16384,startBit,pauseBit]
const playBits=actionBits.slice(0,10).reduce((a,b)=>a|b)
const attackBits=actionBits.slice(4,10).reduce((a,b)=>a|b)
const resyncInput=1024
const storageKey='bloodsport.controls.v2'
function defaults(player,device) {
  if(device==='keyboard') {
    const keys=player
      ? ['Numpad1','Numpad2','Numpad3','Numpad0','Numpad7','Numpad8','Numpad9','Numpad4','Numpad5','Numpad6','NumpadEnter','NumpadDecimal']
      : ['KeyA','KeyS','KeyD','Space','KeyU','KeyI','KeyO','KeyJ','KeyK','KeyL','Enter','Escape']
    const alternate=player?{}:{0:'ArrowLeft',1:'ArrowDown',2:'ArrowRight',3:'ArrowUp',11:'KeyP'}
    return keys.map((key,i)=>[key,alternate[i]||''])
  }
  // Standard API uses west/north/R1 and south/east/R2. Raw sticks vary.
  const row=device==='gamepad'?[2,3,5,0,1,7]:[0,1,2,3,4,5]
  const axes=['a0-','a1+','a0+','a1-']
  return [14,13,15,12,...row,9,8].map((b,i)=>['b'+b,axes[i]||''])
}
function readPreferences() {
  try {
    const p=JSON.parse(localStorage.getItem(storageKey))
    if(p && Array.isArray(p.ports) && p.ports.length===2 && p.ports[0]!==p.ports[1]
      && p.ports.every(n=>Number.isInteger(n)&&n>=0&&n<4)
      && p.maps && p.types && typeof p.maps==='object' && typeof p.types==='object')return p
  } catch {} // Storage may be unavailable for local files.
  return {ports:[0,1],maps:{},types:{}}
}
const prefs=readPreferences()
function savePreferences() {
  try {
    localStorage.setItem(storageKey,JSON.stringify(prefs))
    $('saveState').textContent='Saved on this browser'
  } catch { $('saveState').textContent='Storage unavailable · session only' }
  showKeys()
}
function padAt(player) {
  try {
    const pad=navigator.getGamepads?.()[prefs.ports[player]]
    if(pad?.connected)return pad
  } catch {} // Gamepad API may be denied in an embedded or offline context.
  return null
}
function padType(player,pad) {
  const type=prefs.types[JSON.stringify([player,pad?.id])]
  return type==='fightstick'||type==='gamepad'?type:pad?.mapping==='standard'?'gamepad':'fightstick'
}
function profile(player,device='keyboard',pad=null) {
  const key=JSON.stringify([player,device,pad?.id])
  const rows=prefs.maps[key]
  if(!Array.isArray(rows)||rows.length!==actions.length||!rows.every(row=>
    Array.isArray(row)&&row.length===2&&row.every(c=>typeof c==='string'&&c.length<60))) {
    prefs.maps[key]=defaults(player,device)
  }
  return prefs.maps[key]
}
function padCodes(pad) {
  const codes=new Set()
  pad?.buttons.forEach((b,i)=>{if(b.pressed)codes.add('b'+i)})
  pad?.axes.forEach((a,i)=>{if(Math.abs(a)>.5)codes.add('a'+i+(a<0?'-':'+'))})
  return codes
}
function mapped(rows,codes) {
  let bits=0
  rows.forEach(([a,b],i)=>{if(codes.has(a)||codes.has(b))bits|=actionBits[i]})
  return bits
}
const slots=[0,1].map(()=>({keys:new Set(),pending:new Set(),taps:0,pad:0,sampledPad:0,id:null,blocked:0,interrupted:false}))
let padSuspended=false
// A keyboard shortcut can step, resume or reset between gamepad polls.
// Sample the current report without dispatching menu actions recursively.
function refreshPad(i) {
  const s=slots[i],pad=padAt(i)
  const id=pad?.id??null
  if(s.id!==id) {
    if(s.pad&playBits)s.interrupted=true
    s.id=id
    s.pad=s.sampledPad=s.blocked=0
  }
  const bits=pad?mapped(profile(i,padType(i,pad),pad),padCodes(pad)):0
  const edge=bits&~s.pad
  if(overlay && ((s.pad & ~bits)&playBits))s.interrupted=true
  s.pad=bits
  s.sampledPad&=bits
  s.blocked&=bits
  return edge
}
function discardUnplayed() {
  const s=slots[0]
  refreshPad(0)
  for(const key of s.pending)s.keys.delete(key)
  s.pending.clear()
  s.taps=0
  s.blocked|=s.pad&playBits&~s.sampledPad
  // A release outside an explicit step must not finish a pending motion.
  // Another device may still hold the same logical attack.
  const held=mapped(profile(0),s.keys)|(s.pad&~s.blocked)
  if(recorder.liveFighter().previous&attackBits&~held)s.interrupted=true
}
function interruptAll() {
  for(const s of slots) {
    s.keys.clear()
    s.pending.clear()
    s.sampledPad=0
    s.taps=0
    s.blocked|=s.pad
    s.interrupted=true
  }
}
function samplePlayer(i) {
  const s=slots[i]
  if(stepping)refreshPad(i)
  s.sampledPad=s.pad&~s.blocked
  const bits=(mapped(profile(i),s.keys)|s.taps|s.sampledPad)&playBits
  const sample=bits|(s.interrupted?resyncInput:0)
  s.taps=0
  s.pending.clear()
  s.interrupted=false
  return wasm.bs_clean(sample)
}
function menuInput(bits) {
  if(bits&pauseBit) {
    if(overlay==='moves')backFromGuide()
    else if(overlay==='end')begin(0)
    else pause()
  } else if(bits&startBit) {
    if(overlay) {
      const choices=$('overlay').querySelector('.choices')
      const selected=choices.contains(document.activeElement)?document.activeElement:choices.firstElementChild
      selected?.click()
    }
    else if(stepping)resumePractice()
    else if(!mode)begin()
    else pause()
  }
}
function pollPad() {
  if(padSuspended)return
  if(bindings.open){monitorBindings();return}
  const inPanel=!!overlay
  let handled=false
  for(const [i,s] of slots.entries()) {
    const edge=refreshPad(i)
    if(inPanel||overlay)s.blocked|=edge
    if(!edge)continue
    if(overlay==='fighters') {
      if(i)activeSeat=i
      pickInput(edge)
      handled=true
      continue
    }
    if(!mode && !inPanel && edge&pauseBit) {
      chooseFighters()
      activeSeat=i
      cycleFighter(0)
      handled=true
      continue
    }
    if(handled || (i && !localVersus))continue
    if(inPanel) {
      const choices=Array.from($('overlay').querySelectorAll('.choices button'))
      const current=Math.max(0,choices.indexOf(document.activeElement))
      if(edge & (startBit|16))choices[current]?.click()
      else if(edge & (pauseBit|32))menuInput(pauseBit)
      else if(edge & 15)choices[(current+((edge & 5)?-1:1)+choices.length)%choices.length]?.focus()
      handled=true
    } else if(edge & (startBit|pauseBit)) {
      unlock()
      menuInput(edge)
      handled=true
    }
  }
}
window.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.altKey||e.metaKey)return
  if(bindings.open){bindingKey(e);return}
  const k=e.code
  if(overlay==='fighters') {
    if(k==='Tab' || ((k==='Enter'||k==='Space') && e.target.closest('#overlay button:focus-visible')))return
    const keys=new Set([k])
    const first=mapped(profile(0),keys)
    const bits=first || mapped(profile(1),keys)
    if(bits && !e.repeat){
      if(!first)activeSeat=1
      pickInput(bits)
    }
    e.preventDefault()
    return
  }
  if(k==='Tab'&&e.shiftKey)return
  if(overlay&&(k==='Tab'||((k==='Enter'||k==='Space')&&e.target.closest('#overlay button'))))return
  for(const [i,s] of slots.entries()) {
    if(i&&!localVersus)break
    const bits=mapped(profile(i),new Set([k]))
    if(!bits)continue
    e.preventDefault()
    if(e.repeat)return
    unlock()
    if(bits&(startBit|pauseBit))menuInput(bits)
    else if(!overlay) {
      if(!mode)begin()
      s.keys.add(k)
      s.pending.add(k)
      s.taps|=bits
    }
    return
  }
  if(!['KeyM','KeyC','KeyX','KeyR','KeyG','KeyF','KeyV','KeyB','Tab','Period'].includes(k))return
  e.preventDefault()
  if(e.repeat)return
  unlock()
  if(k==='KeyB')chooseFighters()
  else if(k==='KeyM')guide()
  else if(k==='KeyF')$('full').click()
  else if(k==='KeyV')$('sound').click()
  else if(k==='KeyC')$('controls').click()
  else if(k==='KeyX'&&!mode&&!overlay)begin(1,true)
  else if(k==='Period')stepPractice()
  else if(!overlay) {
    if(k==='Tab')swap()
    if(k==='KeyG'&&mode>=2)changeDummy()
    if(k==='KeyR'&&mode>=2)begin(mode)
  }
})
window.addEventListener('keyup',e=>{
  previewKeys.delete(e.code)
  for(const s of slots)if(s.keys.delete(e.code)&&overlay)s.interrupted=true
})
window.addEventListener('blur',()=>{
  interruptAll()
  previewKeys.clear()
  padSuspended=true
  if(mode&&!overlay&&!bindings.open)pause()
})
window.addEventListener('focus',()=>{padSuspended=false})
