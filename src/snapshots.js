// Blood owns the complete Match. Both Fighter records include their projectiles,
// input history, pending commands and action clocks. Match adds round and freeze
// clocks, CPU seed and intent, and the event batch. No host state crosses here.
export function matchSnapshots(payload,wasm,ptr) {
  const format=1,versions={},revisions=['build','rules','data']
  for(const key of revisions) {
    const value=payload.versions?.[key]
    if(typeof value!=='string'||!value.trim())throw new Error('Missing '+key+' version')
    versions[key]=value
  }
  // Only named i32 fields in declared order. The two @repr(C) records have
  // no padding. Reject a new storage kind until its representation is defined.
  const {match,fighter}=payload
  const fields=match.flatMap(([key,kind])=>{
    if(kind==='i32')return [key]
    if(kind==='Fighter')return fighter.map(field=>key+'.'+field)
    throw new Error('Unknown Match field type '+kind)
  })
  const words=()=>new Int32Array(wasm.memory.buffer,ptr,fields.length)
  function read() {
    const source=words(),state={}
    let i=0
    for(const [key,kind] of match) {
      if(kind==='i32')state[key]=source[i++]
      else {
        const f=state[key]={}
        for(const field of fighter)f[field]=source[i++]
      }
    }
    return state
  }
  // Immediately before input pair N. Only sim_tick advances on every pair.
  function save() {
    const state=read()
    return {format,versions:{...versions},tick:state.sim_tick,state}
  }

  function checkRecord(value,length,name) {
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==length)
      throw new Error('Invalid snapshot '+name)
  }
  function encode(snapshot) {
    if(snapshot?.format!==format)throw new Error('Incompatible snapshot format')
    checkRecord(snapshot,4,'header')
    for(const key of revisions)if(snapshot.versions?.[key]!==versions[key])
      throw new Error('Incompatible snapshot '+key+' version')
    checkRecord(snapshot.versions,revisions.length,'versions')
    const {tick,state}=snapshot
    checkRecord(state,match.length,'Match')
    if(!Number.isInteger(tick)||tick!==state.sim_tick||tick<0)throw new Error('Invalid snapshot tick')
    const result=new Int32Array(fields.length)
    let i=0
    function put(value) {
      if(!Number.isInteger(value)||value< -2147483648||value>2147483647)
        throw new Error('Invalid snapshot field '+fields[i])
      result[i++]=value
    }
    for(const [key,kind] of match) {
      if(kind==='i32')put(state[key])
      else {
        const f=state[key]
        checkRecord(f,fighter.length,key)
        for(const field of fighter)put(f[field])
      }
    }
    return result
  }
  function restore(snapshot) {
    // Stage every field before touching the live match, including on errors.
    const source=encode(snapshot)
    words().set(source)
  }
  function compare(expected,actual) {
    const a=encode(expected),b=encode(actual),tick=expected.tick
    if(tick!==actual.tick)return {tick,field:'sim_tick',expected:tick,actual:actual.tick}
    for(let i=0;i<fields.length;i++)if(a[i]!==b[i])
      return {tick,field:fields[i],expected:a[i],actual:b[i]}
    return null
  }
  return {read,save,restore,compare}
}
