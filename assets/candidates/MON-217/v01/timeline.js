// Display plan only. Geometry and clocks come from the exported move records.
// Each frame is a complete draw instruction. No input or gameplay mutation.
function planReel(data,clip,facing=1,camera=0) {
 const {moves,step}=data, {actor,start,sequence,result}=data.clips[clip]
 const target=1-actor
 const origin=640+camera-facing*Math.floor(start/2)
 let root=origin, other=origin+facing*start
 const frames=[], contacts=[]
 const body=(x,low=false,lift=0)=>[x-40,lift,80,low?145:240]
 const shape=(r,x,sign)=>[x+(sign>0?r.x:-r.x-r.width),r.y,r.width,r.height]
 const meets=([x,y,w,h],[u,v,a,b])=>x<u+a&&x+w>u&&y<v+b&&y+h>v
 const limb=(id,pose,x,dir,lift=0)=>({id,pose,x,dir,lift})
 let action=0,damage=0,meter=0,hit=null,freeze=0
 const idle=(display,pose='neutral',x=root,phase='ready')=>({
   display,action,phase,local:0,owner:limb(actor,pose,x,facing),victim:limb(target,'neutral',other,-facing),
   boxes:{body:body(x),target:body(other)},damage,meter
 })
 for(let n=-23;n<=0;n++) frames.push(idle(n))
 if(!sequence.length){
   for(let n=1;n<=32;n++) {
     action++
     const offset=n<=16?n:16, k=n<=16?n%8:0
     frames.push(idle(n,k?'walk_'+k:'neutral',root+facing*step[actor]*offset,k||n===16?'walk':'ready'))
   }
   return {frames,contacts}
 }
 const at=(move,t)=>move.cues.find(c=>t>=c.from&&t<c.to)
 const runs=sequence.map(k=>moves[k])
 let display=0, projectileSpent=false
 function response() {
   if(!hit)return ['neutral',0]
   const n=Math.max(0,display-hit.display-hit.targetStop)
   if(hit.result==='guard')return [n<hit.blockstun?(hit.low?'low_guard':'guard'):'neutral',0]
   if(hit.result==='parry')return [n>0?'neutral':hit.low?'low_parry':'parry',0]
   if(hit.result==='catch')return ['caught',0]
   if(hit.knockdown) {
     const vy=hit.result==='throw'?8:13
     const lift=n*vy-n*(n-1)/2
     return n<3?['reel',lift]:lift>0?['fall',lift]:['down',0]
   }
   if(n>=hit.hitstun)return ['neutral',0]
   if(n>=hit.hitstun-4)return ['settle',0]
   return [hit.low||hit.move==='wick.matchstep'?'fold':'reel',0]
 }
 function frame(move,t,stopTick=0) {
   display++
   if(!stopTick)action++
   const state=t<move.duration, phase=move.phases.find(p=>t>=p.from&&t<p.to)
   const cue=at(move,t), {projectile,travel,hurt,run:r,outcomes:o}=move
   const throwing=move.command==='LP+LK'
   if(travel){
    const done=Math.max(0,Math.min(t+1,travel.to)-travel.from)
    root=origin+facing*Math.floor(travel.distance*done/(travel.to-travel.from))
   }
   const contact=hit?.move===move.id
   const age=projectile?t-r.from:null
   const shot=projectile&&!projectileSpent&&age>=0&&age<projectile.lifetime
   const attack=shot?shape({...r,x:r.x+age*projectile.speed},root,facing):
    !projectile&&t>=r.from&&t<r.to?shape(r,root,facing):null
   const low=o.guard==='low'
   const crouched=result==='guard'&&low||result==='parry'&&low&&Boolean(attack)
   const exposure=hurt&&t>=hurt.from&&t<hurt.to?shape(hurt,root,facing):null
   const distance=Math.abs(other-root)
   const sampleBody=body(other,crouched)
   let event=null
   const release=throwing&&t===8&&hit?.result==='catch'
   if(!stopTick&&(release||(!contact&&attack&&meets(attack,sampleBody)))){
     const how=throwing?(release?'throw':'catch'):result
     if(how==='whiff')throw Error('Unexpected overlap '+clip)
     const ownerStop=projectile||how==='catch'?0:how==='parry'?(low?19:16):o.hitstop
     const targetStop=how==='catch'?0:how==='parry'?16:o.hitstop
     const push=['catch','parry'].includes(how)?0:o.push
     if(projectile)projectileSpent=true
     other+=facing*push
     const [x,y,w,h]=attack||sampleBody
     const centerX=(Math.max(sampleBody[0],x)+Math.min(sampleBody[0]+80,x+w))/2
     event={move:move.id,display,action,local:t+1,age,distance,after:distance+push,stop:Math.max(ownerStop,targetStop),
       ownerStop,targetStop,result:how,strike:attack,body:sampleBody,point:[centerX,Math.min(y+h/2,sampleBody[3]-12)]}
     contacts.push(event)
     hit={...event,...o,low}
     freeze=ownerStop
     if(how==='hit'||how==='throw')damage+=o.damage
     meter+=move.resources[how==='throw'?'hit':how]||0
   }
   const [reaction,lift]=response()
   const victim=result==='whiff'&&t<22?'retreat':!hit&&result==='guard'?(low?'low_guard':'guard'):reaction
   // Secondary motion on a fixed root. Never displace the source rectangles.
   const rise=move.id==='wick.rising_knee'&&t>=4&&t<26?Math.round(99*Math.sin((t-4)*Math.PI/22)):0
   const hop=move.id==='wick.heel_drop'&&t>=4&&t<15?Math.round(30*Math.sin((t-3)*Math.PI/12)):0
   const holdContact=stopTick&&contact&&hit?.display+hit.ownerStop>=display
   const owner=limb(actor,cue?.name||'neutral',root,facing,rise+hop)
   const elapsed=hit?display-hit.display:null
   const victimStopped=hit&&elapsed>0&&elapsed<=hit.targetStop
   frames.push({display,action,local:state?t+1:0,move:state?move.id:null,
     phase:phase?.kind||'ready',phaseAge:phase?t-phase.from+1:null,age:shot?age:null,cue,
     owner,victim:limb(target,victim,other,-facing,lift),damage,meter,stopTick,
     ownerStop:stopTick?hit.ownerStop:0,targetStop:victimStopped?hit.targetStop:0,
     victimTick:victimStopped?elapsed:0,shot,
     boxes:{body:body(root,state&&move.low),target:holdContact?hit.body:sampleBody,attack,exposure},
     event,effect:elapsed!==null&&elapsed<10?{...hit,elapsed}:null})
 }
 for(const [i,move] of runs.entries()) {
   projectileSpent=false
   const cancel=move.cancels.find(c=>c.target===runs[i+1]?.id)
   const last=cancel?.from??move.duration
   for(let t=0;t<last;t++) {
     frame(move,t)
     const ticks=freeze
     freeze=0
     for(let j=1;j<=ticks;j++)frame(move,t,j)
   }
   if(cancel&&(!hit||hit.move!==move.id||hit.result!=='hit')) throw Error('Invalid cancel '+clip)
 }
 const lastMove=runs.at(-1)
 for(let i=0;i<34;i++) frame(lastMove,lastMove.duration+i)
 return {frames,contacts}
}
if(typeof module!=='undefined')module.exports=planReel
