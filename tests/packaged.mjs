import {matchSnapshots} from '../src/snapshots.js'
import {readFileSync} from 'node:fs'
const read = name => readFileSync(new URL(name, import.meta.url),'utf8')

// Decode the published ABI and move data from the same artifact as the engine.
const payload = JSON.parse(read('../Bloodsport.html').match(/const payload = (.*);\n/)[1])
const bytes = Buffer.from(payload.wasm, 'base64')
const {instance} = await WebAssembly.instantiate(bytes)
const wasm = instance.exports
wasm.__wasm_call_ctors?.()
const fields = payload.match.flatMap(([key, kind]) =>
  kind === 'i32' ? [[key]] : payload.fighter.map(field => [key, field]))
const ptr = wasm.blood_alloc(fields.length * 4, 16)
const {read:state,save:snapshot,restore,compare}=matchSnapshots(payload,wasm,ptr)
export {wasm, ptr, state, payload, bytes, snapshot, restore, compare, matchSnapshots}
