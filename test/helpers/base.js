const Autobee = require('autobee')
const HyperDB = require('hyperdb')
const def = require('../../schema/hyperdb/index')
const { Remote } = require('../..')

async function createBase(t, store, name = 'base', key = null, opts = {}) {
  let remote = null

  const base = new Autobee(store, key, {
    bootstrapWeight: 3,
    ackThreshold: opts.acks ? 1 : Infinity,
    open: (bee) => HyperDB.bee2(bee, def, { autoUpdate: true }),
    apply: (nodes, view) => remote.applyOps(nodes, view.view ?? view)
  })

  remote = new Remote(store, name, { base })
  t.teardown(() => remote.close(), { order: -1 })
  t.teardown(() => base.close(), { order: -2 })
  await remote.ready()

  return { remote, base }
}

function replicate(...bases) {
  const streams = []
  for (let i = 0; i < bases.length; i++) {
    for (let j = i + 1; j < bases.length; j++) {
      const a = bases[i].replicate(true)
      const b = bases[j].replicate(false)
      a.pipe(b).pipe(a)
      a.on('error', () => {})
      b.on('error', () => {})
      streams.push(a, b)
    }
  }
  return () => {
    for (const stream of streams) stream.destroy()
  }
}

async function sync(...bases) {
  for (let round = 0; round < 80; round++) {
    let level = true
    for (const a of bases) {
      await a.updated()
      for (const b of bases) {
        if (a === b) continue
        await b.updated()
        const info = await b.system.get(a.local.key)
        if ((info ? info.length : 0) < a.local.length) level = false
      }
    }
    if (level) {
      for (const base of bases) await base.flush()
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('sync timed out')
}

module.exports = { createBase, replicate, sync }
