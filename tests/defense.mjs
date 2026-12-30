// A fresh copy of the same neutral continuation for every tested input.
// Offsets count input pairs after impact. A held command or a queued
// command is not an action until the corresponding state actually starts.
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {wasm, ptr, state, snapshot, restore, bytes} from './packaged.mjs'

const path = new URL('traces/defense.json',import.meta.url)
const rows = []
const lp=16, hp=4096, down=8
for (const attacker of ['p','cpu']) {
  const defender=attacker==='p'?'cpu':'p'
  const toward=attacker==='p'?2:1, away=3-toward
  function step(a=0,b=0) {
    if(attacker==='p') wasm.bs_step2(ptr,a,b)
    else wasm.bs_step2(ptr,b,a)
    return state()
  }
  for (const [move,command] of Object.entries({
    light:[lp], heavy:[hp], wave:[down,down|toward,toward|lp]
  })) {
    for (const outcome of ['hit','guard','parry']) {
      wasm.bs_pair(ptr,0,1,2,188)
      const start=snapshot()
      const attack=state()[attacker].id
      // Time the defensive input on the first contacting update.
      let index=0
      while(!step(command[index])[attacker].result) assert.ok(++index<30)
      restore(start)
      const inputs=Array.from({length:index+1},(_,t)=>[command[t]||0,
        t!==index?0:outcome==='parry'?away:outcome==='guard'?toward:0])
      let g
      for(const pair of inputs)g=step(...pair)
      const a=g[attacker], d=g[defender]
      const shot=move==='wave'
      assert.equal(g.event,outcome==='parry'?8:outcome==='guard'?2:shot?3:1)
      const stop=outcome==='parry'?16:outcome==='guard'?4:6
      assert.equal(d.stop,stop)
      assert.equal(a.stop,shot?0:outcome==='parry'?(move==='light'?20:18):stop)
      if(shot && outcome==='parry')assert.equal(a.shot_stop,16)
      const result={attacker,fighter_id:attack,move,outcome,impact:index,owner_stop:a.stop,
        defender_stop:d.stop,shot_stop:a.shot_stop}
      for(const who of [attacker,defender])result[who]={}
      for(let offset=1;offset<=48;offset++) {
        const baseline=snapshot()
        for(const who of [attacker,defender]) {
          const back=who===attacker?away:toward
          for(const [action,mask] of [['guard',back],['jab',lp],['walk',3-back]]) {
            if(result[who][action])continue
            restore(baseline)
            const f=(who===attacker?step(mask):step(0,mask))[who]
            if(action==='guard'?f.guard:action==='jab'?f.attack===1 && f.age===1:f.walk>g[who].walk)
              result[who][action]=offset
          }
        }
        restore(baseline)
        g=step()
        inputs.push([0,0])
        if (shot && outcome==='parry' && offset<=16) {
          assert.equal(g[attacker].action_ticks,a.action_ticks+offset)
          assert.equal(g[attacker].shot_ticks,a.shot_ticks)
          assert.equal(g[attacker].sx,a.sx)
          assert.equal(g[attacker].shot,offset<16?4:0)
        }
      }
      for(const who of [attacker,defender]) {
        const r=result[who]
        assert.ok(r.guard && r.jab && r.walk)
        assert.equal(r.walk,r.jab)
        assert.equal(r.guard,who===attacker?r.walk:outcome==='hit'?r.walk-1:1)
      }
      assert.equal(result[defender].jab,stop+d.stun+(d.stun?0:1))
      assert.equal(result[attacker].jab,a.stop+(shot?25:11))
      const expected=snapshot()
      restore(start)
      for(const pair of inputs)step(...pair)
      assert.deepEqual(snapshot(),expected)
      rows.push(result)
    }
  }
}
const report=JSON.stringify({wasm_sha256:createHash('sha256').update(bytes).digest('hex'),
  units:'Zero-based impact tick. Other times count input ticks from impact. Guard is eligibility against an ordinary high. Jab excludes cancels. Walk is a forward step.',
  rows},null,2)+'\n'
if(process.argv[2]==='--refresh')writeFileSync(path,report)
assert.equal(readFileSync(path,'utf8'),report)
console.log(rows.length,'response trials and full-state replays passed')
