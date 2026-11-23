const c = require('compact-encoding')
const { getStruct } = require('../schema/hyperschema')

const TYPES = ['objects', 'ref', 'ref-delete', 'head', 'repo']
const BODIES = TYPES.map((name) => getStruct('@gipop/' + name))

const frame = {
  preencode(state, m) {
    c.uint.preencode(state, m.tag)
    BODIES[m.tag].preencode(state, m.body)
  },
  encode(state, m) {
    c.uint.encode(state, m.tag)
    BODIES[m.tag].encode(state, m.body)
  },
  decode(state) {
    const tag = c.uint.decode(state)
    if (tag >= BODIES.length) return { type: null, body: null }
    return { type: TYPES[tag], body: BODIES[tag].decode(state) }
  }
}

function encode(type, body) {
  const tag = TYPES.indexOf(type)
  if (tag === -1) throw new Error('Unknown op type: ' + type)
  return c.encode(frame, { tag, body })
}

function decode(buffer) {
  return c.decode(frame, buffer)
}

module.exports = { TYPES, encode, decode }
