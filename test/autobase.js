const test = require('brittle')
const b4a = require('b4a')
const { createStore } = require('./helpers')
const { createBase, replicate, sync } = require('./helpers/base')
const git = require('./helpers/git')

function repo(label) {
  const blob = git.blob(label)
  const tree = git.tree([{ mode: '100644', name: label + '.txt', oid: blob.oid }])
  const commit = git.commit({ tree: tree.oid, message: label })
  return { blob, tree, commit, objects: git.toObjects([blob, tree, commit]) }
}

async function create(t) {
  return createBase(t, await createStore(t))
}

function stale(promise) {
  return promise.then(
    () => null,
    (err) => err.code
  )
}

test('a push over an autobase stores objects and moves the ref', async (t) => {
  const { remote, base } = await create(t)
  const one = repo('one')

  await remote.pushRef('refs/heads/main', one.commit.oid, one.objects)

  t.alike(await remote.getAllRefs(), [
    { ref: 'HEAD', symref: 'refs/heads/main', oid: one.commit.oid },
    { ref: 'refs/heads/main', oid: one.commit.oid }
  ])
  t.ok(
    b4a.equals((await remote.getObject(one.blob.oid)).data, one.blob.data),
    'the blob is readable'
  )
  t.ok(b4a.equals(remote.key, base.key), 'the repo is addressed by the bootstrap key')
})

test('the file index is built by apply, not by the pusher', async (t) => {
  const { remote } = await create(t)
  const one = repo('one')

  await remote.pushRef('refs/heads/main', one.commit.oid, one.objects)

  const drive = await remote.toDrive('main')
  t.ok(b4a.equals(await drive.get('/one.txt'), one.blob.data), 'the drive serves the indexed file')
  await drive.close()
})

test('pushRef and deleteRef still check expect over an autobase', async (t) => {
  const { remote } = await create(t)
  const one = repo('one')
  const two = repo('two')
  const ref = 'refs/heads/x'

  const main = repo('main')
  await remote.pushRef('refs/heads/main', main.commit.oid, main.objects)

  t.is(
    await stale(remote.pushRef(ref, one.commit.oid, one.objects, { expect: two.commit.oid })),
    'STALE_REF',
    'a push expecting an oid onto a missing ref is stale'
  )
  t.is(await remote.getObject(one.commit.oid), null, 'a stale push stores nothing')

  await remote.pushRef(ref, one.commit.oid, one.objects, { expect: null })
  t.is(await remote.getBranchRef('x').then((r) => r.oid), one.commit.oid, 'the push landed')

  t.is(
    await stale(remote.pushRef(ref, two.commit.oid, two.objects, { expect: null })),
    'STALE_REF',
    'expecting absence once it exists is stale'
  )
  t.is(
    await stale(remote.pushRef(ref, two.commit.oid, two.objects, { expect: two.commit.oid })),
    'STALE_REF',
    'expecting the wrong oid is stale'
  )

  await remote.pushRef(ref, two.commit.oid, two.objects, { expect: one.commit.oid })
  t.is(await remote.getBranchRef('x').then((r) => r.oid), two.commit.oid, 'the ref moved')

  t.is(await stale(remote.deleteRef(ref, { expect: one.commit.oid })), 'STALE_REF')
  t.is(await remote.deleteRef(ref, { expect: two.commit.oid }), true, 'the delete landed')
  t.is(await remote.getBranchRef('x'), null, 'and the ref is gone')
})

test('a replicating peer derives the same view from the same ops', async (t) => {
  const a = await createBase(t, await createStore(t), 'race')
  const b = await createBase(t, await createStore(t), 'race', a.base.key)

  const stop = replicate(a.base, b.base)
  t.teardown(stop, { order: 1 })

  const start = repo('start')
  await a.remote.pushRef('refs/heads/main', start.commit.oid, start.objects)

  const moved = repo('moved')
  await a.remote.pushRef('refs/heads/main', moved.commit.oid, moved.objects, {
    expect: start.commit.oid
  })
  await a.remote.pushRef('refs/tags/v1', start.commit.oid, start.objects)
  await sync(a.base, b.base)

  t.alike(await b.remote.getAllRefs(), await a.remote.getAllRefs(), 'the refs match')
  t.is(await b.remote.getBranchRef('main').then((r) => r.oid), moved.commit.oid, 'at the tip')

  const drive = await b.remote.toDrive('main')
  t.ok(b4a.equals(await drive.get('/moved.txt'), moved.blob.data), 'and so does the file index')
  await drive.close()
})

test('an unknown op type is skipped, not fatal', async (t) => {
  const { remote, base } = await create(t)
  const c = require('compact-encoding')
  const one = repo('one')

  await base.append(c.encode(c.uint, 99))
  await base.update()
  t.ok(base.opened, 'the base survived an op it cannot read')

  await remote.pushRef('refs/heads/main', one.commit.oid, one.objects)
  t.is(await remote.getBranchRef('main').then((r) => r.oid), one.commit.oid, 'and still applies')
})
