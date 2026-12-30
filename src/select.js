// Fighter and Super Art changes stay in the dialog until both are confirmed.
const playable=payload.roster.flatMap((p,i)=>p.playable?[i]:[])
let seats=[playable[0],playable[1]??playable[0]]
let arts=[0,0]
let picking,pickingArts,activeSeat
function chooseFighters() {
  if(overlay || mode===1)return
  picking=seats.slice()
  pickingArts=arts.slice()
  activeSeat=0
  const keys=profile(0)
  const key=i=>escapeText(keyName(keys[i][0]||keys[i][1]))
  panel('fighters','Choose fighters',
    '<div class="pair">'+[1,2].map(n=>
      '<section aria-label="Player '+n+'"><b>P'+n+'</b><small></small>'+
      '<canvas width="320" height="188" aria-hidden="true"></canvas>'+
      '<div><button aria-label="Previous P'+n+'">‹</button><strong aria-live="polite"></strong>'+
      '<button aria-label="Next P'+n+'">›</button></div>'+
      '<div class="artPicker"><button aria-label="Previous P'+n+' art">‹</button>'+
      '<span aria-live="polite" aria-atomic="true"><span class="artIndex"></span>'+
      '<strong></strong><span class="artInput"></span><span class="artCost"></span></span>'+
      '<button aria-label="Next P'+n+' art">›</button></div></section>'
    ).join('')+'</div><p class="pickHelp"><span>← → Fighter</span><span>↑ ↓ Side</span>'+
    '<span>MP / MK ('+key(5)+' / '+key(8)+') Super Art</span><span>Start to confirm</span></p>',
    [[mode?'Reset with pair':'Confirm',confirmPair],['Cancel',closePanel]])
  for(const [i,section] of [...document.querySelectorAll('.pair section')].entries()) {
    section.onclick=e=>{
      if(e.detail)document.activeElement?.blur()
      activeSeat=i
      const button=e.target.closest('button')
      const delta=button?.matches(':first-child')?-1:1
      if(e.target.closest('.artPicker'))cycleFighter(0,button?delta:0)
      else cycleFighter(delta)
    }
  }
  cycleFighter(0)
}
function cycleFighter(delta,artDelta=0) {
  const index=playable.indexOf(picking[activeSeat])
  picking[activeSeat]=playable[(index+delta+playable.length)%playable.length]
  if(delta)pickingArts[activeSeat]=0
  for(const [i,el] of [...document.querySelectorAll('.pair section')].entries()) {
    const id=picking[i], fighter=payload.roster[id]
    el.classList.toggle('active',i===activeSeat)
    const c=el.querySelector('canvas'), context=c.getContext('2d')
    context.clearRect(0,0,c.width,c.height)
    portrait(id,0,0,c.width,c.height,i?-1:1,context)
    el.querySelector('strong').textContent=fighter.name
    el.querySelector('small').textContent=fighter.artStatus==='candidate'?'Candidate art':fighter.artStatus
    const choices=fighter.arts, count=choices.length
    const n=pickingArts[i]=count?(pickingArts[i]+count+(i===activeSeat?artDelta:0))%count:0
    const art=choices[n], picker=el.querySelector('.artPicker')
    for(const button of picker.querySelectorAll('button'))button.disabled=count<2
    picker.querySelector('.artIndex').textContent='Super Art'+(art?'  '+(n+1)+' / '+count:'')
    picker.querySelector('strong').textContent=art?art.name:'Unavailable'
    picker.querySelector('.artInput').textContent=art?commandText(art.command,i===1):''
    picker.querySelector('.artCost').textContent=art?art.cost+' dots × '+art.stocks+' stock'+(art.stocks===1?'':'s')+
      (fighter.exCost?' · EX '+fighter.exCost:''):''
  }
}
function confirmPair() {
  selectedPair=null
  seats=picking
  arts=pickingArts
  book=0
  begin(mode)
}
function pickInput(bits) {
  if(bits&(15|actionBits[5]|actionBits[8]))document.activeElement?.blur()
  if(bits&(pauseBit|32))return closePanel()
  if(bits&(startBit|16))return confirmPair()
  if(bits&12)activeSeat=1-activeSeat
  cycleFighter(bits&1?-1:bits&2?1:0,bits&actionBits[5]?-1:bits&actionBits[8]?1:0)
}
$('fighters').onclick=chooseFighters
