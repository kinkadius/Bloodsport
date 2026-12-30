// Offline authoring codec. No gameplay state or asset lookups.
const INT_MAX = 2147483647
const contacts = ['hit', 'guard', 'parry', 'whiff']
const threat = phase => phase?.kind === 'active' || phase?.kind === 'release'

function check(ok, message) {
  if (!ok) throw new TypeError(message)
}

function fields(value, required, optional = []) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'expected object')
  const keys = required.split(' ')
  for (const key of keys) check(Object.hasOwn(value, key), 'missing ' + key)
  for (const key of Object.keys(value)) check(keys.includes(key) || optional.includes(key), 'unexpected ' + key)
}

function integer(value, key, min = 0, max = INT_MAX) {
  check(Number.isInteger(value) && value >= min && value <= max, 'invalid ' + key)
}

function text(value, key) {
  check(typeof value === 'string' && value.trim(), 'missing text for ' + key)
  check(!/\b[\w.-]+-\d{3,}\b/.test(value), 'source row IDs belong in evidence only')
}

function list(items, key, allowEmpty = false) {
  check(Array.isArray(items) && (allowEmpty || items.length), 'invalid ' + key)
  return items
}

function index(items, key) {
  const byId = new Map()
  for (const item of list(items, key)) {
    text(item?.id, key + '.id')
    check(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/.test(item.id), 'invalid id ' + item.id)
    check(!byId.has(item.id), 'duplicate id ' + item.id)
    byId.set(item.id, item)
  }
  return byId
}

function identity(record) {
  text(record.name, 'name')
  const {evidence} = record
  fields(evidence, 'note sourceRowIds')
  check(typeof evidence.note === 'string' && evidence.note.trim(), 'missing evidence note')
  for (const id of list(evidence.sourceRowIds, 'sourceRowIds', true))
    check(typeof id === 'string' && /^.+-\d{3,}$/.test(id), 'invalid source row ID')
}

function timeline(move) {
  const {phases, projectile} = move
  const action = phases?.[0]?.kind === 'action'
  if (action) {
    check(move.input.command === 'HP+HK' && phases.length === 1, 'invalid personal action timeline')
    check(list(move.shapes, 'shapes', true).length === 0 && projectile === null,
      'non-striking action cannot have attack shapes or a projectile')
    const o = move.outcomes
    check(o.guard === 'none' && o.parry === 'none' && !o.knockdown &&
      !o.damage && !o.hitstun && !o.blockstun && !o.hitstop && !o.push &&
      [0,'unknown'].includes(o.stun) && [0,'unknown'].includes(o.hitAdvantage) &&
      !move.resources.hit && !move.resources.guard && !move.resources.parry,
      'non-striking action cannot have contact effects')
  }
  const shapes = action ? new Map() : index(move.shapes, 'shapes')
  for (const box of shapes.values()) {
    fields(box, 'id x y width height')
    integer(box.x, 'x')
    integer(box.y, 'y', -INT_MAX)
    integer(box.width, 'width', 1, INT_MAX - box.x)
    integer(box.height, 'height', 1, INT_MAX - Math.max(0, box.y))
  }
  if (projectile !== null) {
    fields(projectile, 'speed lifetime', ['clashWidth','clashY'])
    if ('clashWidth' in projectile) integer(projectile.clashWidth, 'clashWidth', 1, 1280)
    if ('clashY' in projectile) integer(projectile.clashY, 'clashY', 0, 720)
    integer(projectile.speed, 'speed', 1)
    integer(projectile.lifetime, 'lifetime', 1)
  }

  const runs = []
  let end = 0
  for (const [i, phase] of list(phases, 'phases').entries()) {
    fields(phase, threat(phase) ? 'kind from to hitIndex shape' : 'kind from to')
    integer(phase.from, 'phase start')
    check(phase.from === end, 'noncontiguous phase ' + i)
    integer(phase.to, 'phase end', end + 1, INT_MAX - 1)
    end = phase.to
    if (threat(phase)) {
      check(shapes.has(phase.shape), 'missing attack shape')
      check(phase.hitIndex === runs.length + 1, 'invalid hit index')
      check((phase.kind === 'release') === (projectile !== null), 'projectile and release disagree')
      if (projectile) check(!runs.length && end === phase.from + 1, 'expected single release tick')
      runs.push(phase)
    } else if (phase.kind === 'gap') {
      check(phases[i-1]?.kind === 'active' && phases[i+1]?.kind === 'active', 'gap between active runs required')
    } else if (!action) {
      check((phase.kind === 'startup' && i === 0) ||
            (phase.kind === 'recovery' && i === phases.length - 1), 'unexpected phase ' + phase.kind)
    }
  }
  check(action || runs.length, 'missing active run or release')
  let last = -1
  for (const cue of list(move.cues, 'cues')) {
    fields(cue, 'tick cel', ['sound', 'pose'])
    if ('pose' in cue) integer(cue.pose, 'pose', 0, 11)
    integer(cue.tick, 'cue tick', last + 1, end - 1)
    check(last >= 0 || cue.tick === 0, 'missing opening cel')
    last = cue.tick
    text(cue.cel, 'cel')
    if ('sound' in cue) text(cue.sound, 'sound')
  }
  return {runs, end}
}

// Optional v1 combat attributes. A repeated strike re-tests a single
// continuous run. Distinct authored runs keep their own hit indices.
function mechanics(move, runs, end) {
  const m = move.mechanics
  const limits = {
    code:[1,7], buffer:[1,60], guardStop:[0,600], pushX:[0,1280], guardX:[0,1280],
    defenderMeter:[0], parryMeter:[0], impactY:[0,720], event:[1,4], crouchY:[0,720], airY:[0,720],
    stocks:[1,3], juggleCost:[0], chipDamage:[0],
    variantRange:[1,1280], nearWidth:[-1280,1280], farWidth:[-1280,1280],
    impulse:[1,100], invincible:[1,end], launchX:[0,1280], launchY:[1,100],
    hits:[2,100], interval:[1,720], windupStep:[0,1280]
  }
  const flags = ['airborne','scale','chip','super','ex']
  fields(m, 'version', [...Object.keys(limits),...flags])
  check(m.version === 1, 'unsupported mechanics version')
  for (const [key, value] of Object.entries(m)) {
    if (key === 'version') continue
    if (flags.includes(key)) check(typeof value === 'boolean', 'invalid '+key)
    else integer(value, key, ...limits[key])
  }
  if (m.hits || m.interval) {
    check(m.hits && m.interval && runs.length === 1, 'repeat needs one run, hits and interval')
    const {from,to} = runs[0]
    check((m.hits-1)*m.interval < (move.projectile?.lifetime ?? to-from), 'repeat exceeds active span')
  }
  for (const b of move.shapes) {
    if (m.airY != null) check(m.airY < b.y+b.height, 'invalid airY')
    for (const width of [m.nearWidth,m.farWidth]) if (width != null) {
      check(m.variantRange && b.width+width > 0 && b.width+width+b.x <= INT_MAX, 'invalid variant width')
    }
  }
}

function validateMove(move, fighters, moves) {
  fields(move, 'id fighterId name intent input proximity phases shapes projectile outcomes cancels resources cues evidence', ['travel','hurt','mechanics'])
  identity(move)
  const fighter = fighters.get(move.fighterId)
  check(fighter && move.id.startsWith(fighter.id + '.'), 'invalid fighter or move namespace')
  text(move.intent, 'intent')
  const {input, proximity, outcomes, resources} = move
  fields(input, 'command posture states')
  text(input.command, 'command')
  check(['standing', 'crouching', 'airborne'].includes(input.posture), 'invalid posture')
  check((input.posture === 'airborne') === /^8[LMH][PK]$/.test(input.command), 'invalid airborne command or posture')
  if (input.command === 'HP+HK')
    check(input.posture === 'standing' && !move.mechanics?.airborne, 'personal action must be standing')
  for (const state of list(input.states, 'states'))
    check(['neutral', 'cancel', 'reversal'].includes(state), 'invalid input state')
  fields(proximity, 'min max')
  integer(proximity.min, 'proximity min')
  if (proximity.max !== null) integer(proximity.max, 'proximity max', proximity.min + 1)

  fields(outcomes, 'guard parry knockdown damage stun hitstun blockstun hitstop push hitAdvantage')
  for (const key of ['guard', 'parry'])
    check(['low', 'high', 'either', 'none'].includes(outcomes[key]), 'invalid ' + key)
  check(typeof outcomes.knockdown === 'boolean', 'invalid knockdown flag')
  for (const key of ['damage', 'hitstun', 'blockstun', 'hitstop', 'push']) integer(outcomes[key], key)
  if (outcomes.stun !== 'unknown') integer(outcomes.stun, 'stun')
  if (outcomes.hitAdvantage !== 'unknown') integer(outcomes.hitAdvantage, 'hitAdvantage', -INT_MAX)
  fields(resources, 'cost whiff hit guard parry')
  integer(resources.cost, 'cost', 0, move.mechanics?.super ? INT_MAX : fighter.meterCapacity)
  for (const key of contacts) integer(resources[key], key + ' meter', -INT_MAX)

  const {runs, end} = timeline(move)
  if ('mechanics' in move) mechanics(move, runs, end)
  const {super:art, stocks, ex} = move.mechanics ?? {}
  check(!!art === /^236236[LMH]?[PK]$/.test(input.command), 'invalid super command')
  check(!!ex === /^(236|214|623)(PP|KK)$/.test(input.command), 'invalid EX command')
  if (art) {
    check(input.states.includes('neutral') && resources.cost > 0, 'invalid Super Art')
    integer(stocks, 'stocks', 1, Math.floor(INT_MAX/resources.cost))
  } else check(stocks === undefined, 'stocks require a Super Art')
  if (ex) {
    check(resources.cost > 0, 'invalid EX cost')
    const base = input.command.slice(0,-1)
    check([...moves.values()].some(m=>m.fighterId === move.fighterId &&
      m.input.command.replace(/[LMH]([PK])$/, '$1') === base), 'missing EX base special')
  }
  for (const key of ['travel','hurt']) {
    if (!(key in move)) continue
    const span = move[key]
    fields(span, key === 'travel' ? 'from to distance' : 'from to x y width height')
    integer(span.from, key + ' start', 0, end - 1)
    integer(span.to, key + ' end', span.from + 1, end)
    if (key === 'travel') {
      integer(span.distance, 'travel distance', 1)
    } else {
      integer(span.x, 'hurt x')
      integer(span.y, 'hurt y', -INT_MAX)
      integer(span.width, 'hurt width', 1, INT_MAX - span.x)
      integer(span.height, 'hurt height', 1, INT_MAX - Math.max(0, span.y))
    }
  }
  for (const route of list(move.cancels, 'cancels', true)) {
    fields(route, 'kind target outcome hitIndex from to')
    const target = moves.get(route.target)
    check(target && target.fighterId === move.fighterId, 'missing cancel target for ' + move.id)
    check(target.input.states.includes('cancel'), 'target rejects cancel input')
    check(['chain', 'target', 'special', 'super'].includes(route.kind), 'invalid cancel kind')
    check(contacts.includes(route.outcome), 'invalid cancel outcome')
    integer(route.hitIndex, 'cancel hit index', 1, runs.length)
    const run = runs[route.hitIndex - 1]
    integer(route.from, 'cancel start', run.from, end - 1)
    integer(route.to, 'cancel end', route.from + 1, end)
  }
}

function validate(book) {
  fields(book, 'schemaVersion fighters moves')
  check(book.schemaVersion === 1, 'unsupported schemaVersion')
  const fighters = index(book.fighters, 'fighters')
  const moves = index(book.moves, 'moves')
  for (const fighter of fighters.values()) {
    fields(fighter, 'id name health meterCapacity evidence', ['movement','practice'])
    if ('practice' in fighter) {
      fields(fighter.practice, 'refillMeter guardLow')
      for (const value of Object.values(fighter.practice))
        check(typeof value === 'boolean', 'invalid practice rule')
    }
    if ('movement' in fighter) {
      const m = fighter.movement
      fields(m, 'walkForward walkBack dashForward dashBack jump')
      integer(m.walkForward, 'walkForward', 1)
      integer(m.walkBack, 'walkBack', 1)
      for (const dash of [m.dashForward, m.dashBack]) {
        fields(dash, 'ticks distance')
        integer(dash.ticks, 'dash ticks', 1)
        integer(dash.distance, 'dash distance', 1)
      }
      fields(m.jump, 'startup airTicks distance landing')
      for (const [key, value] of Object.entries(m.jump)) integer(value, 'jump '+key, 1)
    }
    check(!fighter.id.includes('.'), 'fighter id must be unqualified')
    identity(fighter)
    integer(fighter.health, 'health', 1)
    integer(fighter.meterCapacity, 'meterCapacity')
  }
  const codes = new Set()
  for (const move of moves.values()) {
    try { validateMove(move, fighters, moves) }
    catch (error) { throw new TypeError(move.id + ' — ' + error.message) }
    if (move.mechanics?.code) {
      const key = move.fighterId+'.'+move.mechanics.code
      check(!codes.has(key), 'duplicate action code '+key)
      codes.add(key)
    }
  }
  for (const fighter of fighters.values()) {
    const kit = book.moves.filter(m=>m.fighterId === fighter.id)
    const arts = kit.filter(m=>m.mechanics?.super)
    const capacities = arts.map(m=>m.mechanics.stocks*m.resources.cost)
    if (arts.length) check(capacities[0] === fighter.meterCapacity, 'default Super Art capacity mismatch')
    for (const move of kit) if (!move.mechanics?.super)
      check(capacities.every(cap=>move.resources.cost<=cap), 'unaffordable cost for selected art')
    const ex = kit.filter(m=>m.mechanics?.ex)
    check(new Set(ex.map(m=>m.input.command)).size===ex.length, 'duplicate EX command')
  }
  return book
}

export const decode = json => validate(JSON.parse(json))
export const encode = book => JSON.stringify(validate(book), null, 2) + '\n'

// Consumers take a move from a decoded book. Elapsed ticks are zero-based.
export function simulation(move) {
  const runs = move.phases.filter(threat).map(({from, to, hitIndex, shape}) => {
    const {x, y, width, height} = move.shapes.find(box => box.id === shape)
    return {from, to, hitIndex, x, y, width, height}
  })
  const duration = move.phases.at(-1).to
  // For a non-strike the entire duration is committed with no active ticks.
  const preActive = runs[0]?.from ?? duration
  const recovery = duration - (runs.at(-1)?.to ?? duration)
  const {damage, hitstun, blockstun} = move.outcomes
  // A flat Move cannot describe inactive gaps. Flight belongs to a separate clock.
  const simple = runs.length === 1 && move.projectile === null && !move.mechanics?.hits
  const bloodMove = simple ? {
    startup: preActive + 1, active: runs[0].to - preActive, recovery,
    damage, reach: runs[0].x + runs[0].width, hitstun, blockstun, hits: 1, interval: 0
  } : null
  return {preActive, duration, recovery, runs, projectile: move.projectile, travel: move.travel ?? null, hurt: move.hurt ?? null, bloodMove}
}

export function frameReadout(move) {
  const {duration, recovery, runs} = simulation(move)
  if (!runs.length) return move.name + ' · action F1–' + duration + ' · act F' + (duration + 1)
  const activity = move.projectile
    ? 'release F' + (runs[0].from + 1) + ', contact depends on travel'
    : 'active ' + runs.map(run => 'F' + (run.from + 1) + '–' + run.to).join(', ')
  return move.name + ' · ' + activity + ' · recovery ' + recovery + ' · act F' + (duration + 1)
}

export function animationCues(move) {
  return move.cues.map(({tick, cel, sound}, i) => ({
    from: tick, to: move.cues[i+1]?.tick ?? move.phases.at(-1).to,
    cel: move.id + '.' + cel, sound: sound ?? null
  }))
}
