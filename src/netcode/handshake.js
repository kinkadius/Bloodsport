import {matchSnapshots} from '../snapshots.js'

const protocol=1
const header=['protocol','session','from','type']
const settings=['fighters','arts','seed','mode','distance']
const peerReasons={
  rejected:'Peer rejected the match. Check versions and selections.',
  cancelled:'Peer cancelled.',
  timeout:'Peer timed out.'
}
const id=value=>typeof value==='string'&&value.trim().length>0
const pair=value=>Array.isArray(value)&&value.length===2
const samePair=(a,b)=>pair(b)&&a[0]===b[0]&&a[1]===b[1]
function record(value,keys) {
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key))
}

function checkSetup(roster,setup,{tick,state}) {
  if(tick!==0||state.phase!==1||state.round!==1||state.practice!==0)
    throw new Error('Expected a fresh versus match at tick zero')
  if(!record(setup,settings)||setup.mode!==1||setup.distance!==0||setup.seed!==state.seed||
     !pair(setup.fighters)||!pair(setup.arts))throw new Error('Invalid match setup')
  for(const [slot,fighter] of [state.p,state.cpu].entries()) {
    const kit=roster[fighter.id]
    if(!kit||kit.id!==setup.fighters[slot]||kit.book!==fighter.book)
      throw new Error('Invalid fighter or move book in slot '+slot)
    // Blood uses zero for a kit without authored Super Arts.
    if(fighter.art!==setup.arts[slot]||fighter.art<0||fighter.art>=Math.max(1,kit.arts.length))
      throw new Error('Invalid Super Art in slot '+slot)
  }
}

// One attempt on a reliable two-peer control channel. The caller binds the
// sender to the connected peer and supplies a fresh, shared session ID on retry.
// Begin both sides before delivering decoded JSON. Forward all replies, even
// the last commit and input. A start result means prepared only. Submit one
// local mask after start, and poll through preparation. Only the one-shot play
// result from submit or receive grants the host tick zero with both inputs.
// A late abort after both submit must still halt play. Handle transport loss
// separately. The caller supplies Blood's bs_clean for canonical input checks.
export function createHandshake({payload,initial,setup,players,localId,session,clean,
                                 timeoutMs=10000,now=()=>performance.now()}) {
  if(!id(session)||!pair(players)||!id(players[0])||!id(players[1])||
     players[0]===players[1]||!players.includes(localId))throw new Error('Invalid session or players')
  if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw new RangeError('Invalid timeout')
  if(typeof clean!=='function')throw new TypeError('Missing Blood input cleaner')
  const slot=players.indexOf(localId),peer=players[1-slot]
  const offer=structuredClone({players,setup,initial,firstTick:0})
  // Only the layout and versions are needed for comparison. No access to
  // either client's live memory, no remote restore and no borrowed buffers.
  const {match,fighter,versions}=payload
  const {compare}=matchSnapshots(structuredClone({match,fighter,versions}))
  compare(offer.initial,offer.initial)
  checkSetup(payload.roster,offer.setup,offer.initial)

  let status='waiting',reason='',deadline=null
  let gotOffer=false,gotReady=false,gotCommit=false,sentCommit=false
  const inputs=[null,null]
  const open=()=>status==='waiting'||status==='prepared'||status==='playing'
  const message=type=>({protocol,session,from:localId,type})
  const result=(send=[],start=null,play=null)=>({status,send,reason,start,play})
  function close(outcome,detail,notify=true) {
    inputs.fill(null)
    status=outcome
    reason=detail+' Start a new invitation.'
    return result(notify?[{...message('abort'),outcome}]:[])
  }
  const reject=detail=>close('rejected',detail+' Check both game versions and selections.')
  function cancel() {
    if(!open())return result()
    return close('cancelled','Match cancelled.')
  }
  const expired=()=>(status==='waiting'||status==='prepared')&&deadline!==null&&now()>=deadline
  const timeout=()=>close('timeout','Match invitation timed out.')
  const poll=()=>expired()?timeout():result()
  function begin() {
    if(deadline!==null||status!=='waiting')return poll()
    deadline=now()+timeoutMs
    return result([{...message('offer'),...structuredClone(offer)}])
  }

  function mismatch(remote) {
    if(!record(remote,[...header,'players','setup','initial','firstTick'])||
       !record(remote.setup,settings))return 'Malformed match offer.'
    if(!samePair(offer.players,remote.players))return 'Player order differs.'
    if(remote.firstTick!==0)return 'First tick differs.'
    for(const key of settings) {
      const a=offer.setup[key],b=remote.setup[key]
      if(Array.isArray(a)?!samePair(a,b):a!==b)return 'Different match '+key+'.'
    }
    try {
      const diff=compare(offer.initial,remote.initial)
      if(diff)return 'Initial state differs at '+diff.field+'.'
    } catch(error) {
      return error.message+'.'
    }
  }

  function input(index,mask) {
    // bs_clean preserves the engine's internal CPU shortcuts. Exclude them
    // from player traffic, even when the rest of the sample is canonical.
    if(!Number.isInteger(mask)||mask<0||mask>0x7fff||(mask&(64|128|256))||clean(mask)!==mask)
      return reject('Invalid player input.')
    if(inputs[index]!==null)return inputs[index]===mask?result():reject('Conflicting tick-zero input.')
    inputs[index]=mask
    const send=index===slot?[{...message('input'),tick:0,mask}]:[]
    if(status!=='prepared'||inputs.includes(null))return result(send)
    status='playing'
    return result(send,null,{tick:0,inputs:[...inputs]})
  }
  function submit(mask) {
    if(expired())return timeout()
    if(status!=='prepared'&&status!=='playing')return result()
    return input(slot,mask)
  }

  function receive(packet) {
    if(!open())return result()
    if(expired())return timeout()
    if(id(packet?.session)&&packet.session!==session)return result()
    if(id(packet?.from)&&packet.from!==peer)return result()
    if(!id(packet?.session)||!id(packet.from))return reject('Malformed control message.')
    if(packet.protocol!==protocol)return reject('Incompatible handshake protocol.')
    if(packet.type==='abort') {
      const {outcome}=packet
      if(!record(packet,[...header,'outcome'])||!id(outcome)||!Object.hasOwn(peerReasons,outcome))
        return reject('Malformed abort.')
      return close(outcome,peerReasons[outcome],false)
    }
    if(deadline===null)return reject('Invitation has not begun.')
    if(packet.type==='input') {
      // A peer's first input may overtake its commit only after our own
      // commit was sent. Retain at most one immutable mask for that peer.
      if(!sentCommit||!record(packet,[...header,'tick','mask'])||packet.tick!==0)
        return reject('Unexpected tick-zero input.')
      return input(1-slot,packet.mask)
    }
    const send=[]
    if(packet.type==='offer') {
      const detail=mismatch(packet)
      if(detail)return reject(detail)
      if(!gotOffer)send.push(message('ready'))
      gotOffer=true
    } else {
      if(!record(packet,header))return reject('Malformed control message.')
      // A ready can overtake the peer's offer. A commit can overtake its
      // ready, but can only be a reply to a ready we actually sent.
      if(packet.type==='ready')gotReady=true
      else if(packet.type==='commit'&&gotOffer)gotCommit=true
      else return reject('Unexpected control message.')
    }
    if(gotOffer&&gotReady&&!sentCommit) {
      send.push(message('commit'))
      sentCommit=true
    }
    if(status!=='waiting'||!sentCommit||!gotCommit)return result(send)
    status='prepared'
    return result(send,{session,slot,...structuredClone(offer)})
  }
  return {begin,receive,submit,poll,cancel}
}
