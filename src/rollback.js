// Local proof policy only. One driver owns a match and a fresh event timeline.
// Each row holds the checkpoint immediately before its ordered input pair.
export function rollbackDriver({snapshots,step,clean,timeline,capacity=12,maxLead=capacity,remote=2}) {
  if(!Number.isSafeInteger(capacity)||capacity<1||
     !Number.isSafeInteger(maxLead)||maxLead<0||maxLead>capacity)
    throw new RangeError('Invalid rollback limits')
  if(remote!==1&&remote!==2)throw new RangeError('Invalid remote player')

  const history=new Map()
  let next=snapshots.save().tick,confirmed=next-1,end=next
  let rewinds=0,maxDepth=0,replaySteps=0
  const oldest=()=>history.keys().next().value??next
  function mask(value) {
    if(!Number.isInteger(value)||value<0||value>0x7fffffff)throw new RangeError('Invalid input mask')
    return clean(value)
  }
  function checkpoint(tick) {
    if(tick===next)return snapshots.save()
    const before=history.get(tick)?.before
    return before?structuredClone(before):null
  }
  function inputs(tick) {
    const row=history.get(tick)
    if(!row)return null
    const {local,predicted,actual}=row
    return {tick,local,predicted,actual}
  }
  function stats() {
    // Sum of UTF-8 JSON records. Excludes presentation and JS heap overhead.
    const encoder=new TextEncoder()
    let historyBytes=0
    for(const row of history.values())historyBytes+=encoder.encode(JSON.stringify(row)).byteLength
    return {next,confirmed,oldest:oldest(),retained:history.size,capacity,maxLead,
      lead:next-confirmed-1,buffered:end-next,historyBytes,rewinds,maxDepth,replaySteps}
  }
  function result(status,from=null,depth=0,events=[]) {
    return {status,next,confirmed,from,depth,events}
  }
  function finish(from=null,depth=0) {
    const previous=confirmed
    while(confirmed+1<next&&history.get(confirmed+1).actual!==null)confirmed++
    // Only hand off the final, contiguous prefix, once per operation.
    return result('ok',from,depth,confirmed>previous?timeline.confirm(confirmed):[])
  }

  function consume(row,before) {
    if(before.tick!==next)throw new Error('Unexpected rollback checkpoint')
    row.before=before
    if(row.actual===null) {
      // Repeat held keys, never the one-tick focus interruption. Recompute
      // following predictions from the corrected stream during replay.
      const prior=history.get(next-1)
      const fighter=remote===2?before.state.cpu:before.state.p
      row.predicted=(prior?.actual??prior?.predicted??fighter.previous)&~1024
    }
    const other=row.actual??row.predicted
    const state=remote===2?step(row.local,other):step(other,row.local)
    if(state.sim_tick!==next+1)throw new Error('Pair did not advance the simulation')
    timeline.record(state)
    next++
    return state
  }

  // Supply an on-time remote sample here. Omit it to simulate a missing one.
  function advance(local,actual) {
    const before=snapshots.save()
    if(before.state.phase===3)return result('terminal')
    if(before.state.phase!==1&&before.state.phase!==2)return result('inactive')
    // Even an on-time sample extends the speculative suffix behind a gap.
    const gap=next-confirmed-1
    if((gap||actual===undefined)&&gap>=maxLead)return result('stalled')
    const row={tick:next,local:mask(local),predicted:null,actual:actual===undefined?null:mask(actual)}
    consume(row,before)
    if(history.size===capacity)history.delete(oldest())
    history.set(row.tick,row)
    end=next
    return finish()
  }

  // Deliver one batch of [tick, remoteMask] pairs in any order. Actuals are
  // immutable. Reject the whole batch before changing history or the match.
  function receive(pairs) {
    const updates=new Map()
    let from=next
    for(const [tick,value] of pairs) {
      if(!Number.isSafeInteger(tick))throw new RangeError('Invalid input tick')
      if(tick<oldest())return result('too-old')
      if(tick>=end)return result('too-far')
      const row=history.get(tick),actual=mask(value)
      const known=updates.get(tick)??row.actual
      if(known!==null&&actual!==known)return result('conflict')
      updates.set(tick,actual)
      if(row.actual===null&&actual!==row.predicted)from=Math.min(from,tick)
    }
    if(from<next)snapshots.restore(history.get(from).before)
    for(const [tick,actual] of updates)history.get(tick).actual=actual
    if(from===next)return finish()

    const depth=next-from
    rewinds++
    maxDepth=Math.max(maxDepth,depth)
    next=from
    while(next<end) {
      const row=history.get(next)
      const state=consume(row,next===from?row.before:snapshots.save())
      replaySteps++
      if(state.phase===3)break
    }
    // A correction can end a match sooner. Keep already submitted pairs in
    // case an earlier gap reopens play, but never expose obsolete checkpoints.
    for(let tick=next;tick<end;tick++)history.get(tick).before=null
    return finish(from,depth)
  }
  return {advance,receive,inputs,checkpoint,stats}
}
