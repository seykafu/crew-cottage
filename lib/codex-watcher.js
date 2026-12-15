const { WATCH_MAX_MS, WATCH_INTERVAL_MS, RESULT_READ_MAX, OUTPUT_MAX } = require('./constants')
const { clean } = require('./normalize')

const emptyMemo = () => ({ sig: '', gonePolls: 0 })
function inspectResult(job, file, memo = emptyMemo(), now) {
  const finish = (outcome, why = '', fields = {}) => ({
    result: { outcome, status: null, threadId: '', report: '', touchedFiles: [], mtimeMs: null, why, ...fields },
    memo: emptyMemo()
  })
  if (now - job.launchedAt > WATCH_MAX_MS) return finish('missing', 'timeout')
  if (file && file.mtimeMs >= job.launchedAt && file.size > 0) {
    const { size, mtimeMs, text } = file
    let data
    if (size <= RESULT_READ_MAX) {
      try { data = JSON.parse(text) } catch {}
    }
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const status = typeof data.status === 'number' ? data.status : null
      const touchedFiles = (Array.isArray(data.touchedFiles) ? data.touchedFiles : [])
        .filter(x => typeof x === 'string').slice(0, 50)
        .map(x => clean(x.split(/[\\/]/).filter(Boolean).slice(-2).join('/'), 200))
      let report = ''
      try { report = String(data.rawOutput ?? '').trim() } catch {}
      return finish(data.status == null || data.status === 0 ? 'done' : 'failed', '', {
        status, mtimeMs, threadId: clean(data.threadId), touchedFiles,
        report: clean(report, OUTPUT_MAX, { multiline: true })
      })
    }
    const sig = size + ':' + mtimeMs
    if (sig === memo.sig) return finish('failed', 'invalid result', {
      mtimeMs, report: clean(text, OUTPUT_MAX, { multiline: true })
    })
    return { result: null, memo: { sig, gonePolls: 0 } }
  }
  const gonePolls = job.gone ? memo.gonePolls + 1 : 0
  return gonePolls >= 2 ? finish('missing', 'no result') : { result: null, memo: { sig: '', gonePolls } }
}

function createCodexWatcher({ fs, now, setTimer, clearTimer, intervalMs = WATCH_INTERVAL_MS, onResult }) {
  let jobs = new Map(), timer = null, pending = null
  function schedule() {
    if (!jobs.size && timer !== null) {
      clearTimer(timer)
      timer = null
    }
    if (jobs.size && !pending && timer === null && setTimer) {
      timer = setTimer(() => {
        timer = null
        return poll()
      }, intervalMs)
    }
  }
  function sync(list) {
    const next = new Map()
    for (const job of list) {
      const item = jobs.get(job.runId) || { memo: emptyMemo() }
      item.job = job
      next.set(job.runId, item)
    }
    jobs = next
    schedule()
  }
  async function pass(onlyPath) {
    for (const [id, item] of [...jobs]) {
      const { resultPath, launchedAt } = item.job
      if (onlyPath && resultPath !== onlyPath) continue
      let file = null
      try {
        if (now() - launchedAt <= WATCH_MAX_MS) {
          const { size, mtimeMs } = await fs.stat(resultPath)
          const text = size && mtimeMs >= launchedAt ? await fs.readFile(resultPath, RESULT_READ_MAX) : null
          file = { size, mtimeMs, text }
        }
      } catch { /* Temporary read errors count as an absent file for this pass. */ }
      if (jobs.get(id) !== item) continue
      const { result, memo } = inspectResult(item.job, file, item.memo, now())
      item.memo = memo
      if (result) {
        jobs.delete(id)
        onResult({ t: 'codex.result', runId: id, ...result })
      }
    }
  }
  function poll(onlyPath) {
    pending ??= pass(onlyPath).finally(() => {
      pending = null
      schedule()
    })
    return pending
  }
  return { sync, poll, stop: () => sync([]) }
}

module.exports = { inspectResult, createCodexWatcher }
