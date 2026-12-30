// Two physical slots per action. Both feed one held bit. The editor previews
// physical reports so players can check their keyboard's rollover limits.
const bindings=$('bindings'), previewKeys=new Set()
const playerNumber=()=>Number($('player').value)
const editDevice=()=>$('device').value
let capture=null, priorCodes=new Set(), editId=null, editRows
function keyName(code) {
  return ({ArrowLeft:'←',ArrowRight:'→',ArrowDown:'↓',ArrowUp:'↑',Escape:'Esc'})[code]
    ||code.replace(/^Key|^Digit/,'').replace(/^Numpad/,'Num ').replace(/^b(\d+)$/,'B$1').replace(/^a(\d+)/,'Axis $1')||'—'
}
function showKeys() {
  const keys=profile(0)
  const footer=$('hints')
  footer.replaceChildren()
  for(const [label,...indices] of [['Move',0,2],['Jump',3],['Crouch',1],['Punch',4,5,6],['Kick',7,8,9],['Back / Down-back to guard']]) {
    const group=document.createElement('div')
    for(const i of indices) {
      const k=document.createElement('kbd')
      k.textContent=keyName(keys[i][0]||keys[i][1])
      group.append(k)
    }
    group.append(label)
    footer.append(group)
  }
}
function renderBindings(message='') {
  const i=playerNumber(),type=editDevice(),pad=padAt(i)
  const keyboard=type==='keyboard'
  editId=pad?.id??null
  editRows=profile(i,type,keyboard?null:pad)
  capture=null
  $('port').value=String(prefs.ports[i])
  $('connected').textContent=pad?'Port '+(prefs.ports[i]+1)+' · '+padType(i,pad)+' · '+pad.id:
    'No controller on port '+(prefs.ports[i]+1)+' · Connect and press a button to identify it.'
  $('bindingHelp').textContent=message||'Choose a binding, then press a key, button or direction. Reusing a binding swaps it with the old one.'
  $('clearBind').hidden=$('cancelBind').hidden=true
  const grid=$('bindRows')
  grid.replaceChildren()
  // Pair each punch with its corresponding kick in the two-column editor.
  for(const n of [0,2,1,3,4,7,5,8,6,9,10,11]) {
    const action=actions[n]
    const row=document.createElement('div')
    row.dataset.action=n
    const label=document.createElement('strong')
    label.textContent=action
    row.append(label)
    editRows[n].forEach((code,j)=>{
      const button=document.createElement('button')
      button.textContent=keyName(code)
      button.disabled=!keyboard&&!pad
      button.setAttribute('aria-label',action+(j?' alternate':' primary'))
      button.onclick=()=>{
        if(!keyboard && padAt(i)?.id!==editId){$('player').onchange();return}
        if(capture)renderBindings()
        capture=[n,j]
        priorCodes=padCodes(padAt(i))
        const cell=grid.querySelector('[data-action="'+n+'"]').querySelectorAll('button')[j]
        cell.setAttribute('aria-pressed','true')
        cell.textContent='…'
        $('bindingHelp').textContent='Press '+(keyboard?'a key':'a button or direction')+' for '+action+'.'
        $('clearBind').hidden=$('cancelBind').hidden=false
      }
      row.append(button)
    })
    grid.append(row)
  }
}
function assignCode(code) {
  const [n,j]=capture
  const i=playerNumber()
  if(code && editDevice()==='keyboard' && profile(1-i).some(row=>row.includes(code))) {
    renderBindings(keyName(code)+' is bound to P'+(2-i)+'. Unbind it there first.')
    return
  }
  const old=editRows[n][j]
  if(code)for(const row of editRows) {
    const at=row.indexOf(code)
    if(at>=0)row[at]=old
  }
  editRows[n][j]=code
  savePreferences()
  renderBindings()
}
function bindingKey(e) {
  if(editDevice()!=='keyboard'||(!capture&&e.target.matches('select')))return
  if(capture) {
    e.preventDefault()
    if(e.code&&!e.repeat)assignCode(e.code)
  } else {
    if(!['Tab','Escape','Enter','Space'].includes(e.code))e.preventDefault()
    previewKeys.add(e.code)
  }
}
function monitorBindings() {
  const pad=padAt(playerNumber())
  if((pad?.id??null)!==editId){$('player').onchange();return}
  const keyboard=editDevice()==='keyboard'
  const codes=keyboard?previewKeys:padCodes(pad)
  if(!keyboard&&capture) {
    const fresh=[...codes].find(c=>!priorCodes.has(c))
    priorCodes=codes
    if(fresh){assignCode(fresh);return}
  }
  for(const row of $('bindRows').children) {
    const buttons=row.querySelectorAll('button')
    editRows[row.dataset.action].forEach((code,j)=>buttons[j].classList.toggle('held',codes.has(code)))
  }
}
$('controls').onclick=()=>{
  interruptAll()
  previewKeys.clear()
  $('device').value='keyboard'
  renderBindings()
  bindings.showModal()
  $('bindingsTitle').focus()
}
$('player').onchange=()=>{
  const i=playerNumber()
  if(editDevice()!=='keyboard')$('device').value=padType(i,padAt(i))
  renderBindings()
}
$('port').onchange=()=>{
  const i=playerNumber(),port=Number($('port').value)
  if(prefs.ports[1-i]===port)prefs.ports[1-i]=prefs.ports[i]
  prefs.ports[i]=port
  savePreferences()
  $('player').onchange()
}
$('device').onchange=()=>{
  const i=playerNumber(),pad=padAt(i)
  if(pad&&editDevice()!=='keyboard') {
    prefs.types[JSON.stringify([i,pad.id])]=editDevice()
    savePreferences()
  }
  renderBindings()
}
$('cancelBind').onclick=()=>renderBindings()
$('clearBind').onclick=()=>assignCode('')
$('restore').onclick=()=>{
  const i=playerNumber(),type=editDevice()
  const rows=defaults(i,type)
  if(type==='keyboard') {
    const other=profile(1-i).flat()
    if(rows.flat().some(c=>c&&other.includes(c))) {
      renderBindings('Another player uses one of these keys. Unbind that key first.')
      return
    }
  }
  editRows.splice(0,editRows.length,...rows)
  savePreferences()
  renderBindings()
}
// Consume the controller state before closing. The dialog's native close
// event can arrive after the next requestAnimationFrame.
function closeBindings() {
  for(const [i,s] of slots.entries()) {
    const pad=padAt(i)
    s.id=pad?.id??null
    s.pad=pad?mapped(profile(i,padType(i,pad),pad),padCodes(pad)):0
  }
  interruptAll()
  bindings.close()
  $('controls').blur()
}

$('done').onclick=closeBindings
bindings.oncancel=e=>{e.preventDefault();closeBindings()}
