import test from 'node:test'
import assert from 'node:assert/strict'
import { createVault } from '../src/sync.js'
import { format, importData, validTripData } from '../src/transfer.js'
import { sameSnapshot } from '../src/reconcile.js'
const one = {
  id: 'a',
  key: 1,
  date: '2030-06-08',
  days: [[2, 1], []],
  locked: [1],
  depart: 540,
  returnBy: 1080,
  stops: [{ kind: 'bath', lat: 35, lng: 138, name: '泡汤' }],
}
const two = { ...one, key: 2, id: 'b' }
const view = (plans = [], favorites = []) => ({ plans, favorites })
const validate = (v) => validTripData(v, (id) => ['a', 'b'].includes(id))
function system() {
  let owner = 'user',
    online = true,
    revision = 0,
    current = view(),
    during,
    lost = false
  const send = async (url, options) => {
    if (!online) throw Error('Offline')
    if (options.method === 'PUT') {
      const body = JSON.parse(options.body)
      if (body.revision !== revision) return Response.json({}, { status: 409 })
      current = body.data
      revision++
      if (during) {
        const fn = during
        during = null
        fn()
      }
      if (lost) {
        lost = false
        throw Error('Disconnected')
      }
      return Response.json({ owner, revision })
    }
    const since = Number(url.split('=')[1])
    return Response.json({ owner, revision, ...(since === revision ? {} : { data: current }) })
  }
  function device() {
    const storage = {
      getItem() {
        return this.value
      },
      setItem(k, v) {
        this.value = v
      },
    }
    const load = () => createVault({ storage, validate, send })
    let app = load()
    const read = () => app.read().current
    return {
      read,
      save: (next) => app.edit(read(), next),
      restart: () => {
        app = load()
      },
      sync: () => app.sync(),
    }
  }
  return {
    device,
    during: (fn) => {
      during = fn
    },
    lost: () => {
      lost = true
    },
    online: (v) => {
      online = v
    },
    owner: (v) => {
      owner = v
    },
    state: () => current,
  }
}
test('a fresh iPhone pulls the Mac trip and favorites, edits offline, restarts, syncs and removes', async () => {
  const s = system(),
    mac = s.device(),
    phone = s.device()
  mac.save(view([one], ['a']))
  await mac.sync()
  await phone.sync()
  assert.deepEqual(phone.read(), mac.read())
  s.online(false)
  phone.save(view([{ ...one, depart: 600 }], ['b']))
  phone.restart()
  await assert.rejects(phone.sync())
  assert.equal(phone.read().plans[0].depart, 600)
  s.online(true)
  mac.save(view([two, one], ['a']))
  await mac.sync()
  await phone.sync()
  await mac.sync()
  assert.ok(sameSnapshot(mac.read(), view([two, { ...one, depart: 600 }], ['b'])))
  assert.deepEqual(mac.read(), phone.read())
  mac.save(view([two]))
  await mac.sync()
  await phone.sync()
  assert.deepEqual(phone.read(), view([two]))
})
test('two devices can save the first trip simultaneously and converge', async () => {
  const s = system(),
    a = s.device(),
    b = s.device()
  a.save(view([one], ['a']))
  b.save(view([two], ['b']))
  await Promise.all([a.sync(), b.sync()])
  await a.sync()
  await b.sync()
  assert.ok(sameSnapshot(a.read(), view([one, two], ['a', 'b'])))
  assert.deepEqual(a.read(), b.read())
})
test('changes made while an upload is in flight are replayed', async () => {
  const s = system(),
    mac = s.device()
  mac.save(view([one], ['a']))
  s.during(() => mac.save(view([two, one])))
  await mac.sync()
  assert.deepEqual(s.state(), view([two, one]))
})
test('lost reply and offline conflict produce only one copy', async () => {
  const s = system(),
    mac = s.device(),
    phone = s.device()
  mac.save(view([one]))
  await mac.sync()
  await phone.sync()
  mac.save(view([{ ...one, depart: 600 }]))
  await mac.sync()
  phone.save(view([{ ...one, depart: 670 }]))
  s.lost()
  await assert.rejects(phone.sync())
  phone.restart()
  await phone.sync()
  await mac.sync()
  assert.equal(mac.read().plans.length, 2)
  assert.deepEqual(
    mac
      .read()
      .plans.map((p) => p.depart)
      .sort(),
    [600, 670],
  )
})
test('refuse a mismatched identity before any writes', async () => {
  const s = system(),
    mac = s.device()
  await mac.sync()
  mac.save(view([one]))
  s.owner('other')
  await assert.rejects(mac.sync(), { code: 'account' })
  assert.deepEqual(s.state(), view())
})
test('migration never includes notes or replaces an existing trip and rejects malformed days', () => {
  const backup = JSON.stringify({ format, ...view([one, two], ['b']), notes: 'local' })
  const here = view([{ ...one, depart: 555 }], ['a'])
  const next = importData(backup, here, (id) => ['a', 'b'].includes(id))
  assert.equal(next.plans.length, 2)
  assert.equal(next.plans.find((p) => p.key === one.key).depart, 555)
  assert.equal(next.notes, undefined)
  assert.deepEqual(
    importData(backup, next, () => true),
    next,
  )
  assert.throws(() =>
    importData(JSON.stringify({ format, ...view([{ ...one, days: [[206], []] }]) }), here, () => true),
  )
})

test('explicit cloud check reads back all fields at the same revision, without altering local data', async () => {
  let cloud = view([one], ['a'])
  const storage = {
    getItem() {
      return this.value
    },
    setItem(k, v) {
      this.value = v
    },
  }
  const send = async (path, options) => {
    assert.equal(options.cache, 'no-store')
    return Response.json({ owner: 'sole', revision: 1, data: cloud })
  }
  const client = createVault({ storage, validate, send })
  await client.sync()
  assert.deepEqual(await client.verify(), { trips: 1, favorites: 1 })
  const original = storage.value
  cloud = view([{ ...one, depart: 555 }], ['a'])
  await assert.rejects(client.verify(), { code: 'mismatch' })
  cloud = view([one], ['b'])
  await assert.rejects(client.verify(), { code: 'mismatch' })
  assert.equal(storage.value, original)
})
