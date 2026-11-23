const Hyperschema = require('hyperschema')
const HyperDB = require('hyperdb/builder')

const SCHEMA_DIR = 'schema/hyperschema'
const DB_DIR = 'schema/hyperdb'

{
  const schema = Hyperschema.from(SCHEMA_DIR)
  const ns = schema.namespace('gip')

  ns.register({
    name: 'repos',
    compact: true,
    fields: [
      { name: 'name', type: 'string', required: true },
      { name: 'key', type: 'buffer', required: true },
      { name: 'description', type: 'string', required: false },
      { name: 'lastPushed', type: 'uint', required: false }
    ]
  })

  // Branches: replaces the single 'refs' blob
  ns.register({
    name: 'branches',
    compact: true,
    fields: [
      { name: 'name', type: 'string', required: true }, // e.g. 'main'
      { name: 'commitOid', type: 'string', required: true }, // HEAD commit
      { name: 'treeOid', type: 'string', required: true }, // root tree of HEAD
      { name: 'author', type: 'string', required: false }, // last commit author
      { name: 'message', type: 'string', required: false }, // last commit message
      { name: 'timestamp', type: 'uint', required: false }, // last commit timestamp
      { name: 'objects', type: 'string', array: true } // all OIDs for rebuild
    ]
  })

  // Files: path-indexed, one per file per branch
  ns.register({
    name: 'files',
    compact: true,
    fields: [
      { name: 'branch', type: 'string', required: true },
      { name: 'path', type: 'string', required: true }, // e.g. '/src/index.js'
      { name: 'oid', type: 'string', required: true }, // blob OID
      { name: 'mode', type: 'string', required: true }, // '100644', '100755', '120000'
      { name: 'size', type: 'uint', required: true },
      { name: 'author', type: 'string', required: false }, // last author to change this file
      { name: 'message', type: 'string', required: false }, // last commit message for this file
      { name: 'timestamp', type: 'uint', required: false } // last changed timestamp
    ]
  })

  // Commit attribution for files rows — which commit last changed each path.
  // Lives beside `files` rather than on it: that struct is compact, and
  // compact structs can't grow fields.
  ns.register({
    name: 'file-commits',
    compact: true,
    fields: [
      { name: 'branch', type: 'string', required: true },
      { name: 'path', type: 'string', required: true },
      { name: 'commitOid', type: 'string', required: true }
    ]
  })

  // Tags: annotated and lightweight tags
  ns.register({
    name: 'tags',
    compact: true,
    fields: [
      { name: 'name', type: 'string', required: true }, // e.g. 'v1.0.0'
      { name: 'oid', type: 'string', required: true }, // tag object OID (or commit OID for lightweight)
      { name: 'commitOid', type: 'string', required: true }, // dereferenced commit OID
      { name: 'treeOid', type: 'string', required: true }, // root tree of the commit
      { name: 'tagger', type: 'string', required: false }, // tag author
      { name: 'message', type: 'string', required: false }, // tag message
      { name: 'timestamp', type: 'uint', required: false }, // tag timestamp
      { name: 'objects', type: 'string', array: true } // all OIDs for rebuild
    ]
  })

  // HEAD: singleton storing the default branch name
  ns.register({
    name: 'head',
    compact: true,
    fields: [
      { name: 'branch', type: 'string', required: true } // e.g. 'main'
    ]
  })

  // Git objects: raw blobs, trees, commits, tags
  ns.register({
    name: 'object-type',
    enum: ['blob', 'tree', 'commit', 'tag'],
    strings: true
  })

  ns.register({
    name: 'objects',
    compact: true,
    fields: [
      { name: 'oid', type: 'string', required: true },
      { name: 'type', type: '@gip/object-type', required: true },
      { name: 'size', type: 'uint', required: true },
      { name: 'data', type: 'buffer', required: true }
    ]
  })

  // Overflow storage for objects larger than the max hypercore block size.
  // Such objects are stored with an empty `data` in @gip/objects (the true
  // length is still in `size`) and their payload is split across these rows,
  // ordered by `index`. Reassembled on read; inline objects never touch this.
  ns.register({
    name: 'object-chunks',
    compact: true,
    fields: [
      { name: 'oid', type: 'string', required: true },
      { name: 'index', type: 'uint', required: true },
      { name: 'data', type: 'buffer', required: true }
    ]
  })

  const ops = schema.namespace('gipop')

  ops.register({
    name: 'objects',
    fields: [
      { name: 'objects', type: '@gip/objects', array: true },
      { name: 'chunks', type: '@gip/object-chunks', array: true }
    ]
  })

  ops.register({
    name: 'ref',
    fields: [
      { name: 'ref', type: 'string', required: true },
      { name: 'oid', type: 'string', required: true },
      { name: 'checked', type: 'bool', required: true },
      { name: 'expect', type: 'string', required: false },
      { name: 'commits', type: 'string', array: true },
      { name: 'head', type: 'string', required: false }
    ]
  })

  ops.register({
    name: 'ref-delete',
    fields: [
      { name: 'ref', type: 'string', required: true },
      { name: 'checked', type: 'bool', required: true },
      { name: 'expect', type: 'string', required: false }
    ]
  })

  ops.register({
    name: 'head',
    fields: [{ name: 'branch', type: 'string', required: true }]
  })

  ops.register({
    name: 'repo',
    fields: [
      { name: 'name', type: 'string', required: true },
      { name: 'key', type: 'buffer', required: false },
      { name: 'description', type: 'string', required: false }
    ]
  })

  Hyperschema.toDisk(schema)
}

// --- HyperDB collection definitions ---

{
  const db = HyperDB.from(SCHEMA_DIR, DB_DIR)
  const ns = db.namespace('gip')

  ns.collections.register({
    name: 'repos',
    schema: '@gip/repos',
    key: ['name']
  })

  ns.collections.register({
    name: 'branches',
    schema: '@gip/branches',
    key: ['name']
  })

  ns.collections.register({
    name: 'files',
    schema: '@gip/files',
    key: ['branch', 'path']
  })

  ns.collections.register({
    name: 'file-commits',
    schema: '@gip/file-commits',
    key: ['branch', 'path']
  })

  ns.collections.register({
    name: 'objects',
    schema: '@gip/objects',
    key: ['oid']
  })

  ns.collections.register({
    name: 'object-chunks',
    schema: '@gip/object-chunks',
    key: ['oid', 'index']
  })

  ns.collections.register({
    name: 'tags',
    schema: '@gip/tags',
    key: ['name']
  })

  ns.collections.register({
    name: 'head',
    schema: '@gip/head',
    key: []
  })

  // List files by path prefix within a branch (directory listing)
  ns.indexes.register({
    name: 'files-by-branch',
    collection: '@gip/files',
    key: ['branch']
  })

  HyperDB.toDisk(db)
}
