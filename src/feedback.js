// World-space contact, positive Y above the stage floor. Face follows the
// incoming strike (outgoing toss for 12), even if the parrier owns the event.
// The caller supplies integer elapsed input ticks. No particle state survives.
function drawImpact(ctx,cue,age) {
  const {kind,x,y,face,projectile}=cue
  if(age<0 || age>=14)return
  const hit=kind===1 || kind===3 || kind===4
  const parry=kind===8 || kind===9
  const grip=kind===10, tech=kind===11, clash=kind===15
  const life=grip?6:parry?14:kind===2 || tech || clash?10:12
  if(age>=life || !(hit || parry || grip || tech || clash || kind===2 || kind===12))return

  ctx.save()
  ctx.translate(x,floor-y)
  ctx.scale(face<0?-1:1,1)
  // Keep ankle contacts above the reflection. Back the hot edge with ink
  // so the same shape survives a black sleeve and the full moon.
  if(y<56)ctx.scale(1,Math.max(.58,y/56))
  ctx.globalAlpha*=Math.min(1,(life-age)/4)
  ctx.lineJoin='round'
  const pen=(d,width=0,ink='#ff0000')=>{
    const p=new Path2D(d)
    ctx.lineWidth=width+5
    ctx.strokeStyle='#000'
    ctx.stroke(p)
    if(width) {
      ctx.lineWidth=width
      ctx.strokeStyle=ink
      ctx.stroke(p)
    } else {
      ctx.fillStyle=ink
      ctx.fill(p)
    }
  }
  const u=age/(life-1), expand=Math.min(age/2,1)
  const flick=(angle,from,length,width)=>{
    ctx.save()
    ctx.rotate(angle)
    ctx.translate(from,0)
    pen(`M0 0L${length*.24} ${-width}L${length} 0L${length*.16} ${width*.68}Z`)
    ctx.restore()
  }
  if(hit || clash) {
    if(projectile || clash) {
      // An imploding shell and severed contrail where the orb vanished.
      for(const dir of clash?[1,-1]:[1]) {
        ctx.save()
        ctx.scale(dir,1)
        ctx.translate(-6-15*u,0)
        ctx.scale(1+.37*u,1+.42*u)
        pen('M-10 -35Q-50 -21 -34 12L-40 3Q-37 27 -7 35Q-47 10 -10 -35Z')
        pen('M-92 -11L-47 -14L-45 -9ZM-73 6L-49 4L-47 8ZM-59 21H-37L-39 25Z')
        ctx.restore()
      }
    }
    if(!clash) {
      // Uneven lengths and a bias into the receiver give a strike its thrust.
      const size=kind===4?1.17:1
      for(const [a,len,w] of [[-1.21,56,5],[-.48,80,7],[.12,57,4],[.83,43,5],[2.1,36,3],[-2.34,40,4]]) {
        flick(a,3+u*u*len,(.7+.3*expand-.76*u*u)*len*size,w*(1-.6*u))
      }
    }
    if(age<4)pen('M-15 -5L-4 -4L-1 -15L4 -5L18 -9L7 1L13 9L2 6L-4 15L-6 4L-16 5L-8 0Z')
  } else if(kind===2) {
    // Rigid impact plane. Two ribs hold their ground while chips kick back.
    ctx.translate(-4+expand*4,0)
    pen('M20 -52L-7 -31V31L20 52L2 26V-26Z')
    pen('M29 -37L11 -24V24L29 37L17 21V-21Z',0,'#c50000')
    for(const sign of [-1,1])flick(sign*2.74,14+u*22,29-14*u,3)
  } else if(parry) {
    // A hollow glint opens out, then sends one long needle upstream.
    const s=.65+expand*.35+.44*u
    ctx.save()
    ctx.scale(s,s)
    pen('M0 -44Q4 -7 32 0Q4 7 0 44Q-4 7 -32 0Q-4 -7 0 -44Z',4)
    if(kind===9)pen('M0 -54L36 0L0 54L-36 0Z',2)
    ctx.restore()
    flick(Math.PI,12+u*46,64-u*32,4)
    flick(-2.43,21+u*32,22-u*11,3)
    flick(2.43,21+u*32,22-u*11,3)
  } else if(grip || tech) {
    // Frame the lower hand, below even a folded thrower's chin.
    // The event stays at its original pivot. A tech still opens at center.
    if(grip) {
      ctx.translate(19,age===0?9:48)
      ctx.scale(.85,.85)
    }
    for(const dir of [-1,1]) {
      ctx.save()
      ctx.scale(dir,dir)
      ctx.translate(tech?u*58:12*(1-expand),0)
      pen('M-5 -22H15L28 -10V12L17 22H6L20 8V-8L12 -15H-5Z')
      if(tech)pen('M-5 -15L4 -7L-5 0L4 9L-5 16',3)
      ctx.restore()
    }
  } else {
    // Two swept hooks carry the release up and over toward the landing side.
    ctx.translate(19+28*u,56-4*u)
    ctx.scale(.82,.82)
    ctx.rotate(.55*u)
    pen('M-64 22Q-9 -63 64 -16L54 -16L75 4Q8 -52 -64 22Z')
    pen('M-37 28Q6 -23 53 2Q6 -14 -37 28Z')
    flick(.82,56+24*u,25-12*u,4)
  }
  ctx.restore()
}
