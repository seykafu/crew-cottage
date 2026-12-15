function clock(start = 0) {
  let now = start, id = 0
  const jobs = new Map()
  function schedule(fn, delay, interval) {
    jobs.set(++id, { fn, at: now + delay, interval })
    return id
  }
  const clear = id => jobs.delete(id)
  return {
    now: () => now,
    timers: {
      setTimeout: (fn, ms) => schedule(fn, ms, 0), clearTimeout: clear,
      setInterval: (fn, ms) => schedule(fn, ms, ms), clearInterval: clear
    },
    async advance(ms) {
      const end = now + ms
      while (jobs.size) {
        const [id, job] = [...jobs].sort((a,b) => a[1].at - b[1].at)[0]
        if (job.at > end) break
        now = job.at
        if (job.interval) job.at += job.interval
        else clear(id)
        await job.fn()
      }
      now = end
    },
    jobs
  }
}
module.exports = { clock }
