// Each consumed input pair publishes one batch, including empty ticks.
// Detach the decision now so a later confirmation never reads a newer round.
function decision(g) {
  const player=({id,art,hp,meter,wins})=>({id,art,hp,meter,wins})
  return {round:g.round,winner:g.winner,rule:g.finish_rule,tick:g.finish_tick,
    ticks:g.ticks,p:player(g.p),cpu:player(g.cpu)}
}
function eventsFor(g) {
  const tick=g.sim_tick-1
  return Array.from({length:g.event_count},(_,sequence)=>{
    const word=g['event_'+sequence],actor=(word>>5)&3,kind=word&31
    const event={tick,actor,sequence,kind,id:tick+':'+actor+':'+sequence}
    if(kind===7 || kind===14)event.result=decision(g)
    if(word>>>7) {
      const side=kind===8 || kind===9 ? 3-actor : actor
      const source=side===2?g.cpu:g.p
      event.x=((word>>7)&2047)-256
      event.y=((word>>18)&2047)-256
      event.projectile=kind===15 || (kind<10 && source.candidate<0)
      event.face=event.projectile && source.speed?Math.sign(source.speed):source.dir
    }
    return event
  })
}

// Replaying from N replaces the entire speculative suffix. Visual effects
// are sampled from this same timeline. Only confirm() publishes sound/results.
export function eventTimeline() {
  let confirmed=-1
  const pending=new Map(),recent=[]
  function record(g) {
    const tick=g.sim_tick-1
    if(tick<=confirmed)return
    if(pending.has(tick))for(const t of pending.keys())if(t>=tick)pending.delete(t)
    pending.set(tick,eventsFor(g))
  }
  function confirm(through) {
    const out=[]
    for(const [tick,events] of pending) {
      if(tick>through)break
      out.push(...events)
      pending.delete(tick)
      confirmed=tick
      if(events.length)recent.push(...events)
    }
    while(recent.length && recent[0].tick<=confirmed-21)recent.shift()
    return out
  }
  function visuals(tick) {
    const cues=[]
    function sample(event) {
      const age=tick-event.tick
      if(age>=0 && (event.kind===5?age<21:event.x!==undefined && age<14))
        cues.push({...event,age})
    }
    recent.forEach(sample)
    for(let i=Math.max(confirmed+1,tick-20);i<=tick;i++)pending.get(i)?.forEach(sample)
    return cues
  }
  return {record,confirm,visuals}
}

// Headless stepping has no dependency on live input, DOM, audio or animation.
function advancePair(first,second) {
  wasm.bs_step2(ptr,first,second)
  return state()
}
