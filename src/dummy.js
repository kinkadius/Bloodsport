// The recorder owns only the initial checkpoint and the two tracks of cleaned
// absolute inputs. Blood resolves each attempt and owns all subsequent state.
const recorder=(()=>{
  const scripts={
    stand:'Stand',crouch:'Crouch',guard:'Guard high',low:'Guard low',
    parry:'Tap forward',down:'Tap down',tech:'Throw tech',jump:'Jump',
    quick:'Quick stand',mix:'Seeded mix',manual:'Drive dummy'
  }
  const limit=3600
  let plan=null,take=null,activity='',index=0,swap=false,flip=false
  let lastMode=0,scope=''
  const bar=$('tape')
  bar.className='labLine'
  bar.innerHTML=`
    <button id="script" title="Choose a dummy response, timing, spacing and starting meter">Script</button>
    <button id="record" title="Record a new take from reset. Step or resume to begin.">Record</button>
    <button id="replay" title="Replay both input tracks">Replay</button>
    <button id="swapTracks" title="Exchange player slots on replay">Swap</button>
    <button id="flipTracks" title="Mirror positions and directions on replay">Flip</button>`

  function controls() {
    const busy=!!activity, saved=!!take?.pairs.length
    $('script').disabled=busy
    $('record').textContent=busy?'Stop':'Record'
    $('record').setAttribute('aria-pressed',String(busy))
    $('record').title=busy?'Stop and pause':'Record from reset. Step or resume to begin. Replaces the previous take.'
    $('replay').disabled=$('swapTracks').disabled=$('flipTracks').disabled=busy||!saved
    $('swapTracks').setAttribute('aria-pressed',String(swap))
    $('flipTracks').setAttribute('aria-pressed',String(flip))
    $('replay').title=saved?'Replay '+take.pairs.length+' ticks · '+description(take.plan):'Record a take first'
  }

  // Checkpoints always start at tick 0. Only the starting roots, side and
  // facing carry a direction then. Do not transform a live motion or history.
  function reset(restarting,p1,p2,distance) {
    const key=book?kits[book]:JSON.stringify([p1,p2].map((n,i)=>[payload.roster[n].id,arts[i]]))
    if(key!==scope) {
      take=null
      swap=flip=false
    }
    if(!restarting||mode!==lastMode||key!==scope)plan=null
    scope=key
    lastMode=mode
    activity=''
    index=0
    // Mode 4 is a plain Blood practice match with empty meters and no refill.
    wasm.bs_pair(ptr,p1,p2,plan?4:mode,plan?.close?144:distance)
    if(!book)wasm.bs_arts(ptr,...arts)
    if(plan?.full) {
      const initial=snapshots.save(),g=initial.state
      for(const f of [g.p,g.cpu]) {
        const fighter=payload.roster[f.id]
        f.meter=book?100:fighter.arts[f.art]?.capacity??fighter.meterCapacity
      }
      snapshots.restore(initial)
    }
    controls()
  }

  function description(p) {
    return p.script==='mix'?'Mix '+p.seed+' / '+scripts[p.choice]:scripts[p.script]
  }
  function playing() {
    return activity==='replay'||activity==='fight'
  }
  function liveFighter() {
    return !playing()&&plan?.choice==='manual'?match.cpu:match.p
  }
  function label() {
    if(!plan)return (mode===2?'STANDING':'GUARDING')+' DUMMY'
    const prefix=activity==='record'?'REC '+index:activity?activity+' '+index+'/'+take.pairs.length:'DUMMY'
    return (prefix+'  '+description(playing()?take.plan:plan)).toUpperCase()
  }
  function toggleLabel() {
    return (plan?'Script':mode===3?'Guard':'Stand')+' · G'
  }

  function setup() {
    if(overlay||mode<2)return
    const p=plan||{script:mode===3?'guard':'stand',delay:0,seed:1}
    const options=Object.entries(scripts).map(([id,name])=>
      '<option value="'+id+'">'+name+'</option>').join('')
    const body=`
      <div class="tapeOptions">
        <label>Response<select id="reaction">${options}</select></label>
        <label>Wait ticks<input type="number" id="delay" min="0" max="3599"></label>
        <label>Mix seed<input type="number" id="mixSeed" min="0" max="65520"></label>
        <label>Spacing<select id="range"><option value="0">Default</option><option value="1">Close · 144</option></select></label>
        <label>Both meters<select id="fill"><option value="0">Empty</option><option value="100">Full</option></select></label>
      </div>
      <p id="scriptHelp"></p>
      <p>Record starts paused from reset. Step with . or press Start to run. Stop saves both tracks for this matchup, up to 60 seconds.</p>
      <p>Replay runs both tracks. Swap exchanges slots. Flip mirrors the arena. Fight plays the saved opponent against live P1.</p>`
    const choices=[['Apply & reset',apply],['Cancel',closePanel]]
    if(take?.pairs.length)choices.push(['Fight clip',()=>play('fight')])
    panel('script','Dummy script',body,choices)
    lab.inert=true
    const dialog=$('overlay').firstElementChild
    dialog.classList.add('tapePanel')
    dialog.onkeydown=e=>{
      e.stopPropagation()
      if(e.key==='Escape')closePanel()
    }
    const reaction=$('reaction'),delay=$('delay'),seed=$('mixSeed')
    reaction.value=p.script
    delay.value=p.delay
    seed.value=p.seed
    $('range').value=+!!p.close
    $('fill').value=p.full?100:0
    function hint() {
      const id=reaction.value
      delay.disabled=['manual','stand'].includes(id)
      seed.disabled=id!=='mix'
      $('scriptHelp').textContent=({
        manual:'P1 controls the dummy. Record a sequence, then use Fight clip to practice against it.',
        stand:'The dummy stays neutral. Use G to return to regular Practice.',
        mix:'The seed picks one response per take from high guard, low guard, forward tap or tech.',
        quick:'After the wait, tap down one tick after floor contact on eligible knockdowns.',
        tech:'Tap LP + LK. Try close spacing, wait 3 ticks and throw on the first tick.',
        parry:'Tap toward the opponent once. Try wait 0 against an immediate jab.'
      })[id]||'The wait starts at reset. A wait of 0 sends the first input on tick 0.'
    }
    reaction.onchange=hint
    hint()
    reaction.focus()
    function apply() {
      for(const input of [delay,seed])if(!input.reportValidity())return
      const script=reaction.value,n=Number(seed.value)
      // Resolve once. Replay consumes the resulting masks without rerolling.
      const roll=(n*173+17)%65521
      const choice=script==='mix'?['guard','low','parry','tech'][roll%4]:script
      plan={script,choice,seed:n,delay:Number(delay.value),full:$('fill').value==='100',close:$('range').value==='1'}
      stepping=true
      begin(mode)
    }
  }

  function response(g) {
    const f=g.cpu,tick=g.sim_tick-plan.delay
    if(tick<0)return 0
    switch(plan.choice) {
      case 'guard':return 256
      case 'low':return 256|8
      // Down-forward avoids an unintended low parry on the first tick.
      case 'crouch':return 8|(f.dir>0?2:1)
      case 'quick':return f.floor_age===1&&f.quick===1?8:0
      case 'parry':return tick===0?(f.dir>0?2:1):0
      case 'down':return tick===0?8:0
      case 'jump':return tick===0?4:0
      case 'tech':return tick===0?16|32:0
      default:return 0
    }
  }

  function record() {
    if(!plan) {
      const script=mode===3?'guard':'stand'
      plan={script,choice:script,delay:0,seed:1}
    }
    stepping=true
    begin(mode)
    take={initial:snapshots.save(),plan,pairs:[]}
    activity='record'
    swap=flip=false
    controls()
    draw()
  }
  function play(kind) {
    // Loading a full-meter take must not change the next reset's settings.
    if(!plan)plan={...take.plan,full:false}
    begin(mode)
    const initial=structuredClone(take.initial),g=initial.state
    if(swap)[g.p,g.cpu]=[g.cpu,g.p]
    if(flip)for(const f of [g.p,g.cpu]) {
      f.x=1280-f.x
      f.dir=-f.dir
      f.side=-f.side
    }
    snapshots.restore(initial)
    match=state()
    configurePractice(!lab.hidden)
    activity=kind
    stepping=false
    controls()
    draw()
  }
  function stop() {
    activity=''
    stepping=true
    interruptAll()
    controls()
  }

  function mirror(keys) {
    return flip&&(keys&3)?keys^3:keys
  }
  function step(p1) {
    if(!plan) {
      wasm.bs_step(ptr,p1)
      return
    }
    if(playing()) {
      const pair=take.pairs[index++]
      const [first,second]=swap?[pair[1],pair[0]]:pair
      wasm.bs_step2(ptr,activity==='fight'?p1:mirror(first),mirror(second))
      if(index===take.pairs.length)stop()
      return
    }
    const manual=plan.choice==='manual'
    const a=manual?0:p1,b=manual?p1:wasm.bs_clean(response(match))
    wasm.bs_step2(ptr,a,b)
    if(activity==='record') {
      take.pairs.push([a,b])
      if(++index===limit)stop()
    }
  }

  $('script').onclick=setup
  $('record').onclick=()=>{
    if(activity){stop();draw()}
    else record()
  }
  $('replay').onclick=()=>play('replay')
  $('swapTracks').onclick=()=>{swap=!swap;controls()}
  $('flipTracks').onclick=()=>{flip=!flip;controls()}
  return {reset,step,label,toggleLabel,liveFighter}
})()
