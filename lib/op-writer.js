const ops = require('./ops')

module.exports = class OpWriter {
  constructor(base, rows, bytes) {
    this._base = base
    this._rows = rows
    this._bytes = bytes
    this._size = 0
    this.objects = []
    this.chunks = []
  }

  async insert(collection, row) {
    if (collection === '@gip/objects') this.objects.push(row)
    else if (collection === '@gip/object-chunks') this.chunks.push(row)
    else throw new Error('Not an object row: ' + collection)

    this._size += row.data ? row.data.byteLength : 0
    if (this.objects.length + this.chunks.length >= this._rows || this._size >= this._bytes) {
      await this.flush()
    }
  }

  async flush() {
    if (this.objects.length === 0 && this.chunks.length === 0) return
    const op = ops.encode('objects', { objects: this.objects, chunks: this.chunks })
    this.objects = []
    this.chunks = []
    this._size = 0
    await this._base.append(op)
  }
}
