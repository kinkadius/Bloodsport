const $ = id => document.getElementById(id)
const ctx = $('game').getContext('2d',{alpha:false})
const W=1280, H=720, floor=602
const red='#ff0000', black='#000000'
const color = r => 'rgb('+Math.floor(r)+' 0 0)'
function surface(w,h) {
  const c=document.createElement('canvas')
  c.width=w; c.height=h
  return c.getContext('2d',{willReadFrequently:true})
}
async function image(url) {
  const im=new Image()
  im.src=url
  await im.decode()
  return im
}
const wasm = (await WebAssembly.instantiate(Uint8Array.from(atob(payload.wasm),s=>s.charCodeAt(0)))).instance.exports
wasm.__wasm_call_ctors?.()
const [roof,...atlases] = await Promise.all(payload.images.map(image))
const back=surface(W,H)
back.drawImage(roof,0,0,W,H)
// Discard non-red channels before any compositing. Add depth behind the silhouettes.
const sky=back.getImageData(0,0,W,H)
for(let y=0,i=0;y<H;y++) {
  const haze=Math.exp(-Math.pow((y-420)/120,2))
  for(let x=0;x<W;x++,i+=4) {
    let gain = 1 - Math.max(0,1-y/185)*.74 - Math.max(0,(y-570)/180)*.6
    const mist = haze * Math.max(0,1-Math.pow((x-640)/560,4))
    sky.data[i]=sky.data[i]*gain+mist*50
    sky.data[i+1]=sky.data[i+2]=0
  }
}
back.putImageData(sky,0,0)
// Package cuts are [left, top, width, height, footX, footY] in sheet pixels.
// Only raw artwork goes through Blood. Prelit atlases can be blitted in place.
function sheet(im,{id,animation}) {
  const {lighting,cuts}=animation
  const frames=new Map()
  function frame(key) {
    const crop=key===null?animation.portrait:cuts[key]
    if(frames.has(crop))return frames.get(crop)
    const [sx,sy,w,h,px=sx,py=sy]=crop
    const cel={image:im,sx,sy,w,h,x:sx-px,y:sy-py}
    if(lighting==='blood') {
      const c=surface(w+16,h+16)
      c.drawImage(im,sx,sy,w,h,8,8,w,h)
      const d=c.getImageData(0,0,w+16,h+16)
      const size=d.data.length, ptr=wasm.blood_alloc(size,16)
      try {
        const buf=new Uint8Array(wasm.memory.buffer,ptr,size)
        buf.set(d.data)
        wasm.bs_light(ptr,size,w+16,h+16)
        d.data.set(buf)
      } finally { wasm.blood_free(ptr,size) }
      c.putImageData(d,0,0)
      Object.assign(cel,{image:c.canvas,sx:0,sy:0,w:w+16,h:h+16,x:sx-px-8,y:sy-py-8})
    }
    frames.set(crop,cel)
    return cel
  }
  const grip=payload.records.find(m=>m?.fighterId===id && m.input.command==='LP+LK')
  // Match RECORD_BASE in records.blood. A shot keeps its own move after recovery.
  const effects=new Map(payload.records.flatMap((m,i)=>m?.fighterId===id && m.mechanics?
    [[m.mechanics.code??8+i,m.mechanics]]:[]))
  return {id,animation,frame,grip,effects}
}
const sprites=payload.roster.map((entry,i)=>sheet(atlases[i],entry))
function portrait(id,x,y,w,h,dir=1,context=ctx) {
  const {animation:a,frame}=sprites[id]
  const [,,width,height]=a.portrait
  const cel=frame(null)
  context.save()
  context.translate(dir<0?x+w:x,y)
  context.scale(dir,1)
  context.imageSmoothingEnabled=false
  context.drawImage(cel.image,cel.sx-cel.x,cel.sy-cel.y,width,height,0,0,w,h)
  context.restore()
}

// Resolve only the post-step snapshot. Holds use one-based action ages,
// so hitstop, cancels and replay need no independent animation clock.
function celKey(f,other) {
  const {id,animation:{poses,states,walk},grip}=sprites[f.id]
  const base=poses[f.pose]
  if(f.down || f.knockdown===2)return states.down ?? base
  if(f.knockdown)return states.fall ?? base
  if(f.throw_phase===3)return states.caught ?? base
  if(f.throw_phase===5)return states.tech ?? base
  if(f.parry_stop)return (f.pose===2?states.lowParry:states.parry) ?? base
  if(f.stun) {
    if(f.in_blockstun)return (f.crouch?states.lowGuard:states.guard) ?? base
    const low=payload.records[other?.record]?.outcomes.guard==='low'
    return (f.stun<=4?states.settle:low?states.fold:states.reel) ?? base
  }
  if(f.throw_phase || f.attack) {
    const move=f.throw_phase?grip:payload.records[f.record]
    const age=f.throw_phase?f.throw_age:f.age
    const cue=move?.cues.findLast(c=>c.tick<age)
    // Numeric pose cues already went through Blood's air/recovery rules.
    return cue && cue.pose===undefined && move.fighterId===id?cue.cel:base
  }
  if(f.y || f.pre_jump || f.landing)return base
  if(f.dash)return (f.dash_dir===f.dir?states.dash:states.retreat) ?? base
  if(f.guard && f.crouch)return states.lowGuard ?? base
  if(!f.crouch && walk.length && (f.relative&3)) {
    const step=f.walk%walk.length
    return walk[f.relative&1?(walk.length-step)%walk.length:step]
  }
  return f.guard?states.guard ?? base:base
}
function box(x,y,w,h,c=red) {
  ctx.fillStyle=c; ctx.fillRect(x,y,w,h)
}
function poly(c,...points) {
  ctx.beginPath()
  for(let i=0;i<points.length;i+=2)ctx.lineTo(points[i],points[i+1])
  ctx.closePath(); ctx.fillStyle=c; ctx.fill()
}
function halo(x,y,r,level) {
  const g=ctx.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,'rgba(255,0,0,'+level+')')
  g.addColorStop(1,'rgba(255,0,0,0)')
  box(x-r,y-r,r*2,r*2,g)
}
function figure(f,t,reflect=false,after=0,key=celKey(f)) {
  const {animation:{scale,states},frame}=sprites[f.id]
  const {image,sx,sy,w,h,x,y}=frame(key)
  ctx.save()
  ctx.translate(f.x-after*f.dir,floor + (reflect ? f.y : -f.y))
  ctx.scale(f.dir*scale,reflect ? -scale*.37 : scale)
  if((f.down || f.knockdown===2) && !states.down) {
    ctx.translate(0,-65)
    ctx.rotate(-.66)
    ctx.translate(0,140)
  }
  if(after) ctx.globalAlpha=.52-after*.0025
  if(reflect) ctx.globalAlpha=.52
  ctx.imageSmoothingEnabled=false
  ctx.drawImage(image,sx,sy,w,h,x,y,w,h)
  ctx.restore()
}
function stage(t,players,cues) {
  ctx.drawImage(back.canvas,0,0)
  for(let i=0;i<132;i++) {
    const y=((i*557+t*(9+i%5))%800)-50
    const x=(i*153.26-y*.12+1280)%1280
    ctx.globalAlpha=.18+.06*(i%4)
    poly(red,x,y,x+1,y,x-1,y+12+i%17,x-2,y+12+i%17)
  }
  ctx.globalAlpha=1
  const keys=players.map((f,i)=>celKey(f,players[1-i]))
  for(const [i,f] of players.entries()) {
    halo(f.x,456-f.y/2,248,.26)
    ctx.fillStyle='#000000de'
    ctx.beginPath();ctx.ellipse(f.x,floor-2,157-f.y*.22,13,0,0,2*Math.PI);ctx.fill()
    figure(f,t,true,0,keys[i])
  }
  for(let i=0;i<64;i++){
    const y=558+(i*101)%162
    const x=i*743%1280
    const phase=(i*23+t)%47
    if(phase<14) {
      ctx.globalAlpha=.66-phase*.044
      box(x-phase,y,phase*2,1)
      if(phase<5) box(x+phase,y-phase,2,2)
    }
  }
  ctx.globalAlpha=1
  const flashes=cues.filter(c=>c.kind===5)
  if(flashes.length)box(0,0,W,H,'#000a')
  for(const {actor,age} of flashes) {
    const f=players[actor-1]
    halo(f.x,floor-152,325,1)
    burst(f.x,floor-152,(21-age)*1.6,0)
  }
  // Keep the gripping hand, parrying wrist or attacking limb in front
  // regardless of the player's seat. Leave the engine's actor order intact.
  const layer=f=>f.parry_stop || f.throw_phase===2 ? 2 : f.attack || f.throw_phase===1 ? 1 : 0
  const order=layer(players[0])>layer(players[1])?[1,0]:[0,1]
  for(const i of order) {
    const f=players[i]
    const {animation:{afterimages,slashes},effects}=sprites[f.id]
    const effect=effects.get(f.attack)
    if(effectsOn && effect?.ex) {
      // Keep both crescents behind the silhouette and hold them in hitstop.
      const angle=f.age*.24
      for(const end of [angle,angle+Math.PI])slash(f.x,floor-f.y-149,122,f.dir,end)
    }
    const travelingArt=effect?.super && payload.records[f.record]?.travel
    if(effectsOn && (afterimages.includes(f.attack) || travelingArt)) {
      for(let n=3;n>0;n--)figure(f,t,false,n*46,keys[i])
    }
    figure(f,t,false,0,keys[i])
    if(effectsOn)for(const fx of slashes)if((f.attack===fx.attack || (effect?.super && effects.get(fx.attack)?.super)) && f.pose===fx.pose)
      slash(f.x,floor-f.y-fx.y,fx.radius,f.dir,fx.end)
  }
  for(const f of players) if(f.shot) wave(f,f.shot_ticks)
  for(const cue of cues)if(cue.kind!==5)drawImpact(ctx,cue,cue.age)
  const dim=ctx.createLinearGradient(0,610,0,720)
  dim.addColorStop(0,'#0000'); dim.addColorStop(1,'#000e')
  box(0,610,1280,110,dim)
}
function slash(x,y,r,dir,end) {
  ctx.save()
  ctx.translate(x,y);ctx.scale(dir,1)
  for(let i=0;i<5;i++){
    ctx.beginPath()
    ctx.arc(0,0,r+i*6,end-1.48+i*.15,end)
    ctx.strokeStyle=i%2===0?red:black
    ctx.lineWidth=6-i
    ctx.stroke()
  }
  ctx.restore()
}
function wave(f,t) {
  const fx=sprites[f.id].effects.get(f.shot)
  const r=fx?.super?78:fx?.ex?48:37
  ctx.save()
  if(fx?.impactY!==undefined)ctx.translate(f.sx,floor-fx.impactY)
  else {
    // Read the live shape even after the owner recovers or starts a new move.
    const b=probeFighter(f)
    ctx.translate(f.sx,floor-b.shot_y-b.shot_height/2)
    ctx.scale(b.shot_width/(2*r),b.shot_height/(2*r))
  }
  ctx.scale(Math.sign(f.speed),1)
  // Leave the rear of floor-skimming supers open so the launching foot
  // and the defender's foot remain visible through the moving crescent.
  if(fx?.super && fx.impactY-r<16) {
    halo(0,0,112,.44)
    for(const [radius,width,ink] of [[61,19,black],[61,11,red],[48,6,black],[48,3,red]]) {
      ctx.beginPath()
      ctx.arc(0,0,radius,-1.92,1.92)
      ctx.strokeStyle=ink
      ctx.lineWidth=width
      ctx.stroke()
    }
    ctx.restore()
    return
  }
  halo(0,0,3*r,.95)
  for(let i=0;i<30;i++) {
    const y=(i*71%(r*2))-r
    const len=r*(1.6+Math.sin(t*.32+i*2.5))
    box(-len,y,len,3,i%3===0?black:red)
  }
  for(let i=0;i<4;i++) {
    ctx.beginPath()
    ctx.arc(0,0,r-i*6,0,Math.PI*2)
    ctx.fillStyle=i%2?red:black
    ctx.fill()
  }
  ctx.rotate(.12*t)
  for(let i=0;i<3;i++){
    ctx.beginPath()
    ctx.arc(0,0,r*.6,0,1.4)
    ctx.strokeStyle=black
    ctx.lineWidth=5;ctx.stroke()
    ctx.rotate(2.094)
  }
  if(effectsOn && fx?.ex)for(const end of [0,Math.PI])slash(0,0,r-5,1,end)
  ctx.restore()
}
function burst(x,y,amount,freeze) {
  ctx.save()
  ctx.translate(x,y)
  const size=amount>12 ? 3 : 1
  halo(0,0,124*size,1)
  for(let i=0;i<22;i++) {
    ctx.rotate(2.4)
    const length=(((37*i)%61)+55)*size*(.75+amount/42)
    const gap=Math.max(0,(9-amount)*8)*size
    const a=freeze?8:4
    poly(black,gap,-a,length+14,0,gap,a)
    poly(red,gap,-a*.62,length,0,gap,a*.62)
  }
  ctx.restore()
}
