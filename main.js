/* tizenbrew-max-mod 1.0.3 - MIT. No build step, so keep to what Chrome 47 (Tizen 3.0) can read: no destructuring,
 * default parameters, async functions, optional chaining or 8-digit colours.
 *
 * TizenBrew evaluates this file in every frame and possibly more than once: very early (document.body may be null), or only
 * after the app has started, when it had to download the file first.
 * How it works: the Max TV app is a webpack/rspack bundle whose classes are all built by one tiny helper
 * (createClass(ctor, protoMembers, staticMembers)). The player lives in lazily loaded chunks, so we watch chunks arrive and,
 * only for the modules that contain the methods we need, hand the module a createClass that lets us wrap those methods.
 * Classes are recognised by their exact (unminified) method names, never by minified names, text or CSS classes.
 * If a class is not found, nothing is touched and the menu says so.
 */
(function () {
  'use strict'

  try { if (window.top !== window) return } catch (e) { return }
  if (!/(^|\.)(max|hbomax)\.com$/.test(location.hostname)) return
  if (window.__maxMod) return

  const VERSION = '1.0.4'
  const CHUNKS = 'webpackChunk_wbd_fuse_ctv_apps_max'
  const T0 = Date.now()
  const mod = { version: VERSION }
  Object.defineProperty(window, '__maxMod', { value: mod })

  // ---------------------------------------------------------------- small helpers
  const state = {
    hooks: { chunks: 'waiting', remote: 'waiting', adBreaks: 'waiting', adState: 'waiting', player: 'waiting', pauseAds: 'waiting' },
    shims: [], drm: {}, mediaError: '', playerError: '', jsError: '', loadError: '', adsSkipped: 0, segmentsSkipped: 0,
    fallbackUsed: 0, booted: false, rateNote: '', keyMap: '', videoSeen: false, codecs: {}, encrypted: false, lastSkip: null, lastAdSkip: null, decodeErrors: 0, delayed: 0, retried: 0
  }
  mod.state = state

  function clean(x, max) { // never show query strings, tokens or ids on screen
    let s
    try { s = typeof x === 'string' ? x : (x && (x.message || x.name)) || String(x) } catch (e) { s = 'unknown' }
    return s.replace(/[?#][^\s)"']*/g, '')
      .replace(/[^\s@"'<>=:,;(]+@[^\s@"'<>,;)]+\.\w+/g, '..')
      .replace(/\b(bearer|basic)\s+[^\s"',;)]+/gi, '$1 ..')
      .replace(/([\w-]*(?:token|auth|authorization|password|passwd|secret|session|e-?mail|user[-_]?(?:name|id)?|api-?key|signature|jwt|cookie)["']?\s*[:=]\s*["']?)(?!(?:bearer|basic) )[^\s"',;&)}]+/gi, '$1..')
      .replace(/[A-Za-z0-9_-]{24,}/g, m => (/^[A-Z_]+$/.test(m) ? m : '..')) // keep names such as DEMUXER_ERROR_COULD_NOT_OPEN
      .replace(/\d{9,}/g, '..').slice(0, max || 150)
  }
  function guard(where, fn) {
    return function () {
      try { return fn.apply(this, arguments) } catch (e) { state.jsError = 'module/' + where + ': ' + clean(e) }
    }
  }

  // ---------------------------------------------------------------- settings
  const STORE = 'maxmod.settings.v1'
  const DEFAULTS = {
    skipAds: true, skipMethod: 'jump', adFallback: 'fast', hidePauseAds: true,
    skipIntro: 'auto', skipRecap: 'auto', skipPromo: 'auto', skipCredits: 'app',
    toasts: true, speed: 1, speedStep: 0.25,
    clock: false, clock24: false, clockHidePlaying: true,
    dim: false, dimAfter: 60, dimLevel: 70, stats: false
  }
  const ALLOWED = { // anything else in storage falls back to the default
    skipMethod: ['jump', 'fast'], adFallback: ['fast', 'mute', 'off'], skipIntro: ['auto', 'app'], skipRecap: ['auto', 'app'], skipPromo: ['auto', 'app'],
    skipCredits: ['auto', 'app'], speedStep: [0.05, 0.1, 0.25, 0.5], dimLevel: [50, 70, 85]
  }
  const listeners = []
  let saveFailed = false
  const cfg = Object.assign({}, DEFAULTS)
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || '{}')
    Object.keys(DEFAULTS).forEach(k => { if (saved && typeof saved[k] === typeof DEFAULTS[k] && (!ALLOWED[k] || ALLOWED[k].indexOf(saved[k]) >= 0)) cfg[k] = saved[k] })
  } catch (e) { /* unreadable settings: use defaults */ }
  if (!(cfg.speed >= 0.5 && cfg.speed <= 2)) cfg.speed = 1
  if (!(cfg.dimAfter > 0)) cfg.dimAfter = DEFAULTS.dimAfter
  function setCfg(key, value) {
    cfg[key] = value
    try { localStorage.setItem(STORE, JSON.stringify(cfg)); saveFailed = false } catch (e) { saveFailed = true; toast(saveNote('Changed')) }
    listeners.forEach(fn => fn(key))
  }
  const saveNote = text => text + (saveFailed ? ' (could not be saved, lasts until you leave)' : '')
  mod.settings = cfg

  // ---------------------------------------------------------------- platform shims (real implementations always win)
  function noteShim(name) { if (state.shims.indexOf(name) < 0) state.shims.push(name) }
  const shimPlatform = guard('shims', function () {
    // The app builds its remote-control key map from getSupportedKeys() without a try/catch.
    const tz = window.tizen
    if (tz) {
      let ok = false
      try { ok = Array.isArray(tz.tvinputdevice.getSupportedKeys()) } catch (e) { /* shim below */ }
      if (!ok) {
        const keys = { MediaPlayPause: 10252, MediaPlay: 415, MediaPause: 19, MediaStop: 413, MediaRewind: 412, MediaFastForward: 417 }
        for (let i = 0; i < 10; i++) keys[i] = 48 + i
        const list = Object.keys(keys).map(name => ({ name: name, code: keys[name] }))
        const real = tz.tvinputdevice || {}
        const dev = Object.create(real)
        const def = (n, v) => Object.defineProperty(dev, n, { value: v, configurable: true })
        def('getSupportedKeys', () => list)
        if (typeof real.registerKey !== 'function') def('registerKey', () => { })
        if (typeof real.registerKeyBatch !== 'function') def('registerKeyBatch', (k, done) => { if (done) done() })
        try { Object.defineProperty(tz, 'tvinputdevice', { value: dev, configurable: true }); noteShim('tvinputdevice') } catch (e) { noteShim('tvinputdevice FAILED') }
      }
    }
    if (document.readyState === 'loading') return // webapis.js may still be loading
    // getPlayerEngineConfigOverrideAsync() calls webapis.systeminfo.isSupportedVideoCodec("AV1") unguarded: if it throws, no video can start.
    let works = false
    try { works = typeof window.webapis.systeminfo.isSupportedVideoCodec('AV1') === 'boolean' } catch (e) { /* shim below */ }
    if (!works) {
      const av1 = () => {
        try { return MediaSource.isTypeSupported('video/mp4; codecs="av01.0.08M.08"') } catch (e) { return false }
      }
      try {
        if (!window.webapis) window.webapis = {}
        const info = Object.create(window.webapis.systeminfo || {})
        Object.defineProperty(info, 'isSupportedVideoCodec', { value: c => c === 'AV1' && av1(), configurable: true })
        Object.defineProperty(window.webapis, 'systeminfo', { value: info, configurable: true })
        noteShim('systeminfo.AV1')
      } catch (e) { noteShim('systeminfo.AV1 FAILED') }
    }
  })
  shimPlatform()
  document.addEventListener('readystatechange', shimPlatform) // "interactive" fires before the app's deferred scripts run

  // ---------------------------------------------------------------- playback sessions
  // One session per player event bus. `ad` is only ever set from the app's own ad events.
  const sessions = new WeakMap()
  const open = [] // sessions with a live player, most recently loaded last
  let current = null // the last of those: a preview replaces it only until the preview closes
  mod.session = () => current

  function sessionFor(bus) {
    let s = sessions.get(bus)
    if (!s) { s = { adapter: null, hops: {} }; resetSession(s); sessions.set(bus, s) }
    return s
  }
  function resetSession(s) {
    endAd(s)
    s.live = false; s.streamMs = 0; s.contentMs = 0; s.pods = []; s.marks = []; s.done = {}; s.tries = {}; s.hops = {}; s.expect = null; s.jump = null; s.seg = null; s.land = null; s.typed = false; s.hint = false
  }
  function videoOf(s) {
    try { return (s && s.adapter && s.adapter.getVideoElement()) || null } catch (e) { return null }
  }
  function podAt(s, ms) {
    return s.pods.filter(p => ms >= p.start - 500 && ms < p.end - 100)[0] || null
  }

  // ---- ads
  // A skip counts only when progress events show the playhead got past the break faster than playing it would have.
  function newSkip(kind, from, to) { return state.lastSkip = { kind: kind, at: Date.now(), from: from, to: to, result: 'waiting' } }
  // Time the video could have been playing since x.at: loading and paused time is taken off, so a slow skip still counts as one.
  function clocked(s, x) {
    const idle = setInterval(guard('clock', () => {
      const v = videoOf(s)
      if ((s.expect !== x && s.seg !== x) || Date.now() - x.at > 60000) { clearInterval(idle); return }
      if (!ready(s) || (v && v.paused)) x.idle += 250
    }), 250)
    return x
  }
  function playable(s, x) { const v = videoOf(s); return Math.max(0, Date.now() - x.at - x.idle) * ((v && v.playbackRate) || 1) * 1.2 }
  function expectSkip(s, pod) {
    if (s.expect && s.expect.pod.end <= pod.start + 100) checkSkip(s, pod.start) // back-to-back breaks: being here proves the last one is behind us
    const rec = state.lastAdSkip = newSkip('ad', s.streamMs, pod.end)
    if (s.expect && s.expect.pod.end === pod.end) s.expect.rec = rec
    else s.expect = clocked(s, { pod: pod, from: s.streamMs, at: Date.now(), idle: 0, rec: rec })
    return rec
  }
  function checkSkip(s, streamMs) {
    const x = s.expect
    if (!x) return
    const played = playable(s, x)
    if (streamMs >= x.pod.end - 100) {
      s.expect = null
      const jumped = streamMs - x.from > played && streamMs < x.pod.end + played + 5000
      if (x.rec.result === 'waiting') x.rec.result = jumped ? 'ok' : 'played through'
      x.rec.landed = Date.now()
      if (!jumped) return
      state.adsSkipped++
      if (cfg.toasts) toast('Ad break skipped')
    } else if (Date.now() - x.at - x.idle > 15000) { s.expect = null; x.rec.result = 'did not move' }
  }
  // Never jump while the player is still loading or seeking: a skip fired at that moment can leave a player loading for good.
  function ready(s) { const v = videoOf(s); return !v || (v.readyState >= 3 && !v.seeking) }
  // Nor straight after another jump: the player needs a moment of real playback to finish the first one.
  function settled(s) {
    if (!ready(s)) return false
    const v = videoOf(s), l = s.land
    if (!l || !v) return true
    if (Date.now() - l.at > 60000) { s.land = null; return true }
    if (l.pos === undefined || v.currentTime < l.pos) { // the clock starts at the first sight of the landing place
      if (Math.abs(v.currentTime - l.from) < 0.5 && Date.now() - l.at < 1000) return false // the jump has not happened yet
      l.pos = v.currentTime
      return false
    }
    if (v.currentTime - l.pos < 0.6) return false
    s.land = null
    return true
  }
  // Every jump is watched until playback is healthy again. If it is still loading after 12 s (the player's own stall handling
  // starts at 5 s), ask for the same position once more, half a second later. Once only.
  function jumped(s, rec, again) {
    const v = videoOf(s)
    s.jump = { at: Date.now(), from: v ? v.currentTime : NaN, again: again, retried: false, rec: rec }
    if (v) s.land = { at: Date.now(), from: v.currentTime }
  }
  function checkJump(s) {
    const j = s && s.jump, v = videoOf(s)
    if (!j || !v) return
    const at = v.currentTime, secs = (Date.now() - j.at) / 1000
    if (v.ended || (v.paused && ready(s))) { s.jump = null; return } // finished, or paused by the viewer
    // Still where it was, or playing on from there: the player has not carried out the jump yet.
    if (at > j.from - 0.3 && at < j.from + secs * v.playbackRate + 0.5) {
      if (secs < 12) return
      if (ready(s)) { s.jump = null; return } // ignored, not stuck: the ad and intro code deal with that
    } else if (j.pos === undefined) { j.pos = at; return } // first sight of the landing place
    else if (Math.abs(at - j.pos) > 0.4) { // playing on, or the viewer went elsewhere
      s.jump = null
      if (j.retried) j.rec.result += ', recovered'
      return
    }
    if (secs < 12) return
    if (j.retried) { s.jump = null; j.rec.result = 'stuck loading'; return }
    j.retried = true; j.at = Date.now(); j.pos = undefined; j.from = NaN
    state.retried++
    j.rec.result = 'stuck, retried'
    j.again()
  }
  function beginAd(s, pod) { // pod = {start,end} in stream ms, or null when the app does not say (live)
    if (s.ad && pod && s.ad.pod && s.ad.pod.start === pod.start) return
    s.ad = { pod: pod, since: Date.now(), nextTry: 0 }
    // Deferred: we are inside the player's own range transition here.
    setTimeout(guard('ad', () => handleAd(s)), 0)
  }
  function adHint(s) { // these events can arrive early or late, so act only while the playhead is inside a known break
    s.hint = true
    const pod = podAt(s, s.streamMs)
    if (pod) beginAd(s, pod)
  }
  function endAd(s) {
    s.hint = false
    if (!s.ad) return
    s.ad = null
    stopFallback(s)
  }
  function reseek(s, ms) {
    const v = videoOf(s), to = v && v.duration * 1000 < ms + 1500 ? ms : ms + 500
    if (s.adapter && typeof s.adapter._seekInternal === 'function') s.adapter._seekInternal(to, to)
  }
  function handleAd(s) {
    if (!s.ad || !cfg.skipAds) return
    const pod = s.ad.pod, now = Date.now()
    const canSeek = cfg.skipMethod === 'jump' && !s.live && pod && pod.end > pod.start && s.adapter && typeof s.adapter._seekInternal === 'function'
    if (canSeek && !settled(s)) { // look again shortly; progress events may not come while it loads
      if (!s.waiting) {
        s.waiting = true
        if (!s.ad.delayed) { s.ad.delayed = true; state.delayed++ }
        setTimeout(guard('wait', () => { s.waiting = false; if (s.ad && s.ad.pod === pod) handleAd(s) }), 250)
      }
      return
    }
    if (canSeek && now >= s.ad.nextTry) {
      const t = s.tries[pod.start] || (s.tries[pod.start] = { n: 0, end: pod.end }) // forgotten once the break is behind us
      const hops = s.hops[pod.start] = (s.hops[pod.start] || []).filter(at => now - at < 6000) // stops a tug-of-war with the player
      if (t.n < 2 && hops.length < 3) {
        t.n++; hops.push(now)
        s.ad.nextTry = now + 3000
        const rec = expectSkip(s, pod)
        // Same internal call the app's timeline manager uses for its own programmatic seeks.
        jumped(s, rec, () => reseek(s, pod.end))
        s.adapter._seekInternal(pod.end, pod.end)
        return
      }
    }
    if (!canSeek || now >= s.ad.nextTry) startFallback(s)
  }
  const MUTED = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted')
  function startFallback(s, quiet) {
    if (s.fallback) return
    const fastMethod = cfg.skipMethod === 'fast' && !s.live
    if (cfg.adFallback === 'off' && !fastMethod) return
    const v = videoOf(s)
    if (!v) return
    const f = s.fallback = { video: v, wish: v.muted, fast: !s.live && (fastMethod || cfg.adFallback === 'fast') }
    s.expect = null
    v.muted = true
    // The app re-applies its volume (and so un-mutes) after reloads. While the ad runs, remember what it or the viewer asks for instead.
    try { Object.defineProperty(v, 'muted', { configurable: true, enumerable: true, get: () => MUTED.get.call(v), set: x => { f.wish = !!x } }) } catch (e) { /* keepMuted still works */ }
    applyRate(s)
    if (quiet) return
    state.fallbackUsed++
    if (cfg.toasts) toast(f.fast && v.playbackRate > 1 ? 'Ad muted and sped up' : 'Ad muted')
  }
  function keepMuted(s) {
    const f = s.fallback
    if (!f) return
    if (f.video !== videoOf(s)) { stopFallback(s); startFallback(s, true) } else if (!MUTED.get.call(f.video)) MUTED.set.call(f.video, true)
  }
  listeners.push(key => {
    if (!current || (key !== 'skipAds' && key !== 'adFallback' && key !== 'skipMethod')) return
    stopFallback(current) // the next progress event applies the new choice
    if (key === 'adFallback') return
    current.tries = {}
    if (current.ad) current.ad.nextTry = 0
  })
  function stopFallback(s) {
    const f = s.fallback
    if (!f) return
    s.fallback = null
    delete f.video.muted
    f.video.muted = f.wish
    applyRate(s, true)
  }
  // On some TVs a jump from ad to programme breaks the sound decoder. Only an error within 5 s of landing counts, and the
  // method changes for good at the second such skip: one error can have other causes.
  function noteError(text) {
    const k = state.lastAdSkip
    if (!k || k.failed || !/decode/i.test(text) || Date.now() - (k.landed || k.at) > (k.landed ? 5000 : 15000)) return
    k.failed = true; k.result += ', then decode error'
    if (++state.decodeErrors < 2 || cfg.skipMethod !== 'jump') return
    setCfg('skipMethod', 'fast')
    toast(saveNote('This TV cannot jump past ads. They will now fast-forward, muted'))
  }

  // ---- markers (intro / recap / promo / credits) from the app's playback info
  // setting, label, longest believable length in minutes
  const KINDS = { intro: ['skipIntro', 'Intro', 5], recap: ['skipRecap', 'Recap', 10], 're-cap': ['skipRecap', 'Recap', 10], promo: ['skipPromo', 'Promo', 10], credits: ['skipCredits', 'Credits', 30] }
  function readMarks(playable) {
    const infos = (playable && playable.streamInfos) || []
    const marks = []
    for (let i = 0; i < infos.length && !marks.length; i++) {
      (infos[i].videoPeriods || []).forEach(p => {
        if (p.type !== 'main') return;
        (p.annotations || []).forEach(a => {
          const kind = a.type === 'skip' && KINDS[a.secondaryType]
          const len = a.endMs - a.startMs
          if (!kind || !(a.startMs >= 0 && len > 2000 && len <= kind[2] * 60000)) return // also drops missing and NaN times
          if (p.durationMs > 0 && a.endMs > p.durationMs + 1000) return
          marks.push({ cfg: kind[0], name: kind[1], start: a.startMs, end: a.endMs })
        })
      })
    }
    return marks
  }
  // Like ads, an intro counts as skipped only once the playhead is seen past it. A request the player ignores is repeated once.
  function askMark(s, m) {
    jumped(s, s.seg.rec, () => s.adapter && s.adapter.seek(m.end + 500))
    s.seg.asked = Date.now()
    s.adapter.seek(m.end) // what the app's own "Skip Intro" button calls (content ms)
  }
  function checkSeg(s) {
    const x = s.seg, m = x.mark, ms = s.contentMs, played = playable(s, x)
    if (ms >= m.end - 1000) {
      s.seg = null
      const jumped = ms - x.from > played && ms < m.end + played + 5000
      x.rec.result = jumped ? (x.rec.result === 'waiting' ? 'ok' : x.rec.result) : ms > m.end + played + 5000 ? 'viewer moved' : 'played through'
      if (!jumped) return
      state.segmentsSkipped++
      if (cfg.toasts) toast(m.name + ' skipped')
    } else if (ms < m.start - 1000) { s.seg = null; x.rec.result = 'viewer moved' } else if (!x.again && !s.ad && settled(s) && Date.now() - x.asked > 3000) {
      x.again = true
      askMark(s, m)
    } else if (Date.now() - x.at - x.idle > 15000) { s.seg = null; x.rec.result = 'did not move' }
  }
  function checkMarks(s) {
    if (s.seg) return checkSeg(s)
    if (s.ad || s.live || !s.adapter) return
    const v = videoOf(s)
    if (!v || v.paused) return
    for (let i = 0; i < s.marks.length; i++) {
      const m = s.marks[i]
      if (s.done[i] || cfg[m.cfg] !== 'auto' || s.contentMs < m.start || s.contentMs > m.end - 1500) continue
      if (!settled(s)) return // the next progress event looks again
      s.done[i] = true // once per playback, so rewinding into an intro lets you watch it
      const rec = newSkip(m.name.toLowerCase(), s.contentMs, m.end)
      s.seg = clocked(s, { mark: m, from: s.contentMs, at: Date.now(), idle: 0, rec: rec })
      askMark(s, m)
      return
    }
  }

  const onProgress = guard('progress', function (s, streamMs, contentMs) {
    checkSkip(s, streamMs)
    s.streamMs = streamMs; s.contentMs = contentMs
    Object.keys(s.tries).forEach(k => { if (streamMs >= s.tries[k].end || streamMs < k - 1500) delete s.tries[k] })
    watch(s)
    keepMuted(s)
    if (s.hint && !s.ad) { const pod = podAt(s, streamMs); if (pod) beginAd(s, pod) }
    if (s.ad) {
      const p = s.ad.pod
      if (p && !s.live && (streamMs < p.start - 1000 || streamMs >= p.end)) endAd(s)
      else handleAd(s)
    }
    checkMarks(s)
    if (!s.rateChecked) { s.rateChecked = true; applyRate(s) }
  })

  // ---------------------------------------------------------------- playback speed
  const watched = new WeakSet() // videos whose rate we have changed at least once
  const attached = new WeakSet()
  function wantedRate(s) {
    if (s.fallback) return s.fallback.fast ? 2 : 1
    const v = videoOf(s)
    if (!v || s.live || !(v.duration >= 180)) return 1 // live streams and short previews stay at normal speed
    return cfg.speed
  }
  function watch(s) { // attach our listeners to a video element once
    const v = videoOf(s)
    if (!v || attached.has(v)) return
    attached.add(v)
    const again = guard('rate', () => { if (videoOf(current) === v) applyRate(current) })
    let resets = 0, since = 0
    v.addEventListener('ratechange', guard('rate', () => {
      if (!watched.has(v) || videoOf(current) !== v || v.playbackRate === wantedRate(current)) return
      if (Date.now() - since > 10000) { since = Date.now(); resets = 0 }
      if (++resets > 8) { state.rateNote = 'TV keeps resetting speed'; toast('Speed stays ' + v.playbackRate + 'x: the TV keeps resetting it'); return }
      setTimeout(again, 50)
    }));
    ['loadedmetadata', 'playing', 'durationchange'].forEach(e => v.addEventListener(e, again))
    v.addEventListener('encrypted', () => { state.encrypted = true })
    v.addEventListener('error', guard('error', () => {
      if (!v.error) return
      state.mediaError = 'code ' + v.error.code + ['', ' ABORTED', ' NETWORK', ' DECODE', ' SRC_NOT_SUPPORTED'][v.error.code] + ' ' + clean(v.error.message || '', 400)
      noteError(state.mediaError)
    }))
    if (cfg.speed !== 1) again()
  }
  function applyRate(s, force) {
    const v = videoOf(s)
    if (!v) return
    watch(s)
    const want = wantedRate(s)
    if (want === 1 && !watched.has(v) && !force) return // never touch a video at default settings
    if (v.playbackRate === want) return
    watched.add(v)
    try { v.playbackRate = want; state.rateNote = v.playbackRate === want ? '' : 'TV ignored ' + want + 'x' } catch (e) { state.rateNote = 'speed refused: ' + clean(e) }
  }
  function setSpeed(x) {
    x = Math.min(2, Math.max(0.5, Math.round(x * 100) / 100))
    setCfg('speed', x)
    const s = current, v = videoOf(s)
    if (s) applyRate(s, true)
    let text = 'Speed ' + x + 'x'
    if (v && v.playbackRate !== x) { // say what is really happening, not just what was asked for
      if (s.fallback) text += ' after this ad'
      else if (s.live) text += ' saved. Live streams stay at 1x'
      else if (!(v.duration >= 180)) text += ' saved. Short videos stay at 1x'
      else text = 'Speed stays ' + v.playbackRate + 'x: the TV refused ' + x + 'x'
    }
    toast(saveNote(text))
  }

  // ---------------------------------------------------------------- hooks into the app's classes
  function wrap(proto, name, make) {
    const orig = proto[name]
    if (typeof orig !== 'function') throw new Error('missing ' + name)
    const w = make(orig)
    Object.defineProperty(proto, name, { value: w, configurable: true, writable: true, enumerable: false })
  }
  function after(proto, name, fn) { // run fn after the original; the original's result and exceptions are untouched
    const safe = guard(name, fn)
    wrap(proto, name, orig => function () {
      const r = orig.apply(this, arguments)
      safe.call(this, arguments, r)
      return r
    })
  }

  function closeSession(s) { const i = open.indexOf(s); if (i >= 0) open.splice(i, 1) }

  // Under TizenBrew the TV can withhold window.tizen. The app then uses a computer-keyboard map without Back (10009) or the media keys.
  // Codes: Samsung's TVInputDevice table; names: the ones the app itself gives those keys when window.tizen exists.
  const REMOTE = { 10009: 'Back', 27: 'Back', 10252: 'PlayPause', 415: 'Play', 19: 'Pause', 413: 'Stop', 412: 'Rewind', 417: 'Forward', 65376: 'Done', 65385: 'Cancel' }
  for (let i = 0; i < 10; i++) REMOTE[48 + i] = String(i)
  let leaving = 0
  function leaveApp() { // back to the page that opened the app (TizenBrew), however many screens deep we are
    if (Date.now() - leaving < 5000) return // two presses must not go back twice
    leaving = Date.now()
    const nav = window.navigation && window.navigation.currentEntry
    if (nav) history.go(-nav.index - 1)
    else { // older TVs: one step at a time. Screens inside the app answer with popstate; leaving the app does not.
      let left = history.length
      const back = e => { if (e) e.stopImmediatePropagation(); if (left-- > 0 && Date.now() - leaving < 2000) history.go(-1); else window.removeEventListener('popstate', back, true) }
      window.addEventListener('popstate', back, true)
      back()
    }
    setTimeout(() => { window.close(); toast('Press the Home button to leave') }, 2000) // only seen if neither worked
  }

  let entering = false // true while the player decides what to do with the break it just reached
  const TARGETS = [
    { // The app's own remote-control map for Samsung TVs.
      hook: 'remote', marker: 'safeRegisterTizenKeys', statics: true, keys: ['getKeyMapAsync', 'safeRegisterTizenKeys'],
      patch(c) {
        wrap(c, 'getKeyMapAsync', orig => function () {
          return orig.apply(this, arguments).then(map => {
            if (!map || map[10009]) { state.keyMap = 'app'; return map }
            state.keyMap = 'added'
            const full = Object.assign({}, map, REMOTE)
            delete full[8] // the TV map has no Backspace, so deleting text cannot leave the screen
            return full
          })
        })
      }
    },
    { // "Yes" on the exit dialog: the app only knows tizen.application.
      hook: null, marker: 'launchExternalApp', statics: true, keys: ['exit', 'requiresCloseDialog', 'launchExternalApp'],
      patch(c) {
        if (c.exit.maxmod) return
        wrap(c, 'exit', orig => function () {
          let native = false
          try { native = typeof window.tizen.application.getCurrentApplication().exit === 'function' } catch (e) { /* not available */ }
          if (!native) return leaveApp()
          setTimeout(leaveApp, 3000) // still here: the TV refused
          return orig.apply(this, arguments)
        })
        c.exit.maxmod = true
      }
    },
    { // The player's record of which ad breaks were already watched. The player itself jumps over watched breaks and allows
      // seeking past them, so answering "watched" makes it skip with its own code. VOD only.
      hook: 'adBreaks', marker: 'isAdBreakOrSlotViewed', keys: ['isAdBreakOrSlotViewed', 'markAdBreakAsViewed', 'markAdBreakSlotAsForgiven'],
      patch(p) {
        wrap(p, 'isAdBreakOrSlotViewed', orig => function (brk) {
          // While a break is being entered and the player is not ready, let it start; handleAd() then skips it once it has loaded.
          if (entering && current && !settled(current)) return orig.apply(this, arguments)
          try { if (cfg.skipAds && cfg.skipMethod === 'jump' && brk && brk.parent && brk.parent.isManifestTypeDynamic === false) return true } catch (e) { /* fall through */ }
          return orig.apply(this, arguments)
        })
      }
    },
    { // The class that turns "already watched" into a seek: tells us when a break is being entered, and what was skipped.
      hook: null, marker: 'isAdBreakOrSlotViewed', keys: ['onActiveRangeEntered', '_handleChapterOrPromoRangeEnded', '_mediateSeekForStaticManifest'],
      patch(p) {
        const note = (args, r) => {
          const s = current, to = r && r.destination && r.destination.valueMs
          if (!s || !(to > 0) || r.reason !== 'SKIP_VIEWED_AD_BREAK' || r === args[1] || !cfg.skipAds) return
          const rec = expectSkip(s, s.pods.filter(p => p.start < to && to >= p.end - 100 && to < p.end + 1500).pop() || { start: s.streamMs, end: to })
          jumped(s, rec, () => reseek(s, to))
        };
        ['onActiveRangeEntered', '_handleChapterOrPromoRangeEnded'].forEach(n => {
          after(p, n, note)
          wrap(p, n, orig => function () { entering = true; try { return orig.apply(this, arguments) } finally { entering = false } })
        })
      }
    },
    { // Player event bus: the app's own ad, timeline and progress events.
      hook: 'adState', marker: 'publishAdRollStart', keys: ['publishAdRollStart', 'publishAdRollEnd', 'publishTimelineUpdate', 'publishPlaybackProgress', 'publishActiveRangeChange', 'publishLegacyActiveRangeChange'],
      patch(p) {
        after(p, 'publishPlaybackSessionInitiatedEvent', function () { resetSession(sessionFor(this)) })
        after(p, 'publishPlaybackSessionInvalidatedEvent', function () { resetSession(sessionFor(this)) })
        after(p, 'publishPlaybackInfoResolutionEndEvent', function (a) { const s = sessionFor(this); s.marks = readMarks(a[0]); s.done = {} })
        after(p, 'publishTimelineUpdate', function (a) {
          const s = sessionFor(this)
          const live = a[3] === true
          if (live !== s.live) { s.live = live; applyRate(s) }
          s.pods = ((a[0] && a[0].children) || []).filter(c => c.type === 'AdPod' && c.endTime > c.startTime).map(c => ({ start: c.startTime, end: c.endTime }))
        })
        after(p, 'publishPlaybackProgress', function (a) { onProgress(sessionFor(this), a[0], a[1]) })
        // Newer timeline manager: typed ranges.
        after(p, 'publishActiveRangeChange', function (a) {
          const s = sessionFor(this), r = a[0] && a[0].range
          if (!r) return
          s.typed = true // exact on its own, so the older events (which can arrive late) are not needed on live streams
          // A break holding any PROMO item is typed PROMO_BREAK by the app and is not covered by the adBreaks hook.
          if (r.rangeType !== 'LINEAR_AD' && r.rangeType !== 'TARGETED_PROMO') return endAd(s)
          beginAd(s, r.parent && r.parent.endTimeMs > r.parent.startTimeMs ? { start: r.parent.startTimeMs, end: r.parent.endTimeMs } : null)
        })
        // Older ad plugin: AdPod / ContentChapter ranges.
        after(p, 'publishLegacyActiveRangeChange', function (a) {
          const s = sessionFor(this), r = a[1]
          if (!r) return
          if (r.type === 'ContentChapter') return endAd(s)
          if (r.type !== 'AdPod') return
          if (s.live) return s.typed ? undefined : beginAd(s, null)
          adHint(s)
        })
        after(p, 'publishAdRollStart', function () {
          const s = sessionFor(this)
          if (s.live) return s.typed ? undefined : beginAd(s, null)
          adHint(s)
        })
        after(p, 'publishAdRollEnd', function () { const s = sessionFor(this); if (s.live || !podAt(s, s.streamMs)) endAd(s) });
        ['publishPlayerError', 'publishRecoverablePlayerError'].forEach((n, i) => after(p, n, function (a) {
          state.playerError = (i ? 'recovered ' : '') + clean(String(a[0])) + ' ' + clean(a[1] || '', 300)
          noteError(state.playerError)
        }))
      }
    },
    { // The object between the player API and the media engine: gives us the video element and the app's own seek.
      hook: 'player', marker: '_resolveRelativePositionToContentPositionMs', keys: ['getVideoElement', '_observeCurrentTime', '_resolveRelativePositionToContentPositionMs', 'load', 'seek'],
      patch(p) {
        const own = guard('load', function (a) { const s = sessionFor(a._eventBus); s.adapter = a; s.rateChecked = false; closeSession(s); open.push(s); current = s })
        wrap(p, 'load', orig => function () { own(this); return orig.apply(this, arguments) })
        wrap(p, 'destroy', orig => function () {
          guard('destroy', a => { const s = sessionFor(a._eventBus); resetSession(s); s.adapter = null; closeSession(s); if (current !== s) return; current = open[open.length - 1] || null; if (current) applyRate(current) })(this)
          return orig.apply(this, arguments)
        })
      }
    },
    { // Still-image ads shown while paused: stop the timer that would request one.
      hook: 'pauseAds', marker: '_startDelayTimer', keys: ['_startDelayTimer', '_cancelDelayTimer', '_emitHiddenState'],
      patch(p) {
        wrap(p, '_startDelayTimer', orig => function () { if (!cfg.hidePauseAds) return orig.apply(this, arguments) })
      }
    }
  ]
  const MARKERS = TARGETS.map(t => t.marker).filter((m, i, all) => all.indexOf(m) === i)

  const inspectClass = guard('class', function (ctor, members, statics) {
    const has = list => { const names = {}; if (Array.isArray(list)) list.forEach(m => { names[m.key] = true }); return names }
    const own = has(members), stat = has(statics)
    TARGETS.forEach(t => {
      if (!t.keys.every(k => (t.statics ? stat : own)[k])) return
      try { t.patch(t.statics ? ctor : ctor.prototype); if (t.hook) state.hooks[t.hook] = 'ok' } catch (e) {
        if (t.hook) state.hooks[t.hook] = 'failed'
        state.jsError = 'module/hook: ' + clean(e)
      }
    })
  })

  const fnText = Function.prototype.toString
  function isClassHelper(m) {
    return !!m && typeof m._ === 'function' && m._.length === 3 && /\(\w+\.prototype,\s*\w+\)/.test(fnText.call(m._))
  }
  function wrapFactory(factory, markers) {
    const wrapped = function (module, exports, req) {
      let helper = null
      const req2 = function (id) {
        const m = req(id)
        if (helper && helper.real === m) return helper.fake
        if (!isClassHelper(m)) return m
        const make = m._
        const fake = Object.create(m, { _: { value: function (ctor, members, statics) { const r = make.apply(this, arguments); inspectClass(ctor, members, statics); return r } } })
        helper = { real: m, fake: fake }
        return fake
      }
      Object.setPrototypeOf(req2, req) // req.d, req.e, req.n ... keep working
      const r = factory.call(this, module, exports, req2)
      TARGETS.forEach(t => { if (t.hook && markers.indexOf(t.marker) >= 0 && state.hooks[t.hook] === 'waiting') state.hooks[t.hook] = 'missing' })
      return r
    }
    return wrapped
  }
  const scanModules = guard('scan', function (modules) {
    Object.keys(modules || {}).forEach(id => {
      const f = modules[id]
      if (typeof f !== 'function') return
      const src = fnText.call(f)
      const found = MARKERS.filter(m => src.indexOf(m) >= 0)
      if (found.length) modules[id] = wrapFactory(f, found)
    })
  })
  // TizenBrew downloads this file while the page is already starting, so the app has often read its key map and built its
  // platform class before we run. Then repair the running app itself, which its renderer knows as stage.application.
  // Until that has really happened, state.keyMap stays empty and translate() turns the remote's keys into ones the app knows.
  let platform = [], lateTried = false
  const fixLate = guard('late', function () {
    const P = !state.keyMap && !lateTried && window.lng && window.lng.Stage && window.lng.Stage.prototype, orig = P && P.updateFrame
    if (typeof orig !== 'function') return
    lateTried = true
    P.updateFrame = function () {
      const app = this.application, map = app && (app._keyMap || app.__keymap) // Max's own application class, or the renderer's
      if (map) {
        P.updateFrame = orig
        guard('late', () => {
          if (!map[10009]) { Object.assign(map, REMOTE); delete map[8]; state.keyMap = 'added late' }
          const t = TARGETS.filter(x => x.marker === 'launchExternalApp')[0]
          platform.forEach(get => { const m = get(); Object.keys(m).forEach(k => { const c = m[k]; if (typeof c === 'function' && t.keys.every(n => typeof c[n] === 'function')) t.patch(c) }) })
        })()
      }
      return orig.apply(this, arguments)
    }
  })
  guard('chunks', function () {
    const list = window[CHUNKS] = window[CHUNKS] || []
    let push = list.push // already the runtime's push if we are late
    const late = push !== Array.prototype.push
    list.forEach(c => { if (!late) scanModules(c[1]) })
    let active = null
    const hooked = function (chunk) {
      // The runtime keeps whatever push it finds (us) as its parent and calls it back with the same chunk: just store it then.
      if (!chunk || chunk === active) return Array.prototype.push.apply(list, arguments)
      const outer = active
      active = chunk
      try { scanModules(chunk[1]); state.hooks.chunks = 'ok'; return push.apply(list, arguments) } finally { active = outer }
    }
    // Modules that never pass through push: those in the runtime's own file (the Samsung platform code), or registered before us.
    // The runtime installs its push just before it starts the app, so this runs before any of them has executed.
    let scannedAll = false
    const scanAll = () => {
      if (!scannedAll) {
        scannedAll = true; hooked([['maxmod'], {}, req => {
          if (late) platform = Object.keys(req.m).filter(id => fnText.call(req.m[id]).indexOf('launchExternalApp') >= 0).map(id => () => req(id))
          scanModules(req.m)
        }])
      }
    }
    Object.defineProperty(list, 'push', { configurable: true, get: () => hooked, set: v => { push = v; scanAll() } })
    if (late) scanAll()
  })()

  // ---------------------------------------------------------------- diagnostics data
  window.addEventListener('error', e => {
    const t = e.target
    if (t && t !== window && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
      const src = String(t.src || t.href || '')
      if (src.indexOf('$WEBAPIS') < 0) state.loadError = 'could not load ' + src.replace(/[?#].*/, '').split('/').pop().slice(0, 60)
    } else if (e.message) state.jsError = clean(e.message)
  }, true)
  window.addEventListener('unhandledrejection', e => { state.jsError = 'promise: ' + clean(e.reason) })

  guard('codecs', function () { // note which formats the app feeds to the decoder; calls pass through untouched
    const note = type => { const m = /^(audio|video)\/(\w+).*codecs="?([^";]+)/.exec(String(type)); if (m) state.codecs[m[1]] = m[3] };
    [[window.MediaSource, 'addSourceBuffer'], [window.SourceBuffer, 'changeType']].forEach(pair => {
      const C = pair[0], name = pair[1]
      const orig = C && C.prototype[name]
      if (orig) C.prototype[name] = function (type) { const r = orig.apply(this, arguments); try { note(type) } catch (e) { /* only a note */ } return r }
    })
  })()

  function probeDrm() {
    if (state.drmStarted) return
    state.drmStarted = true
    const conf = [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.640028"' }], audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] }];
    [['PlayReady', 'com.microsoft.playready'], ['PlayReadyRec', 'com.microsoft.playready.recommendation'], ['Widevine', 'com.widevine.alpha']].forEach(pair => {
      const name = pair[0], id = pair[1]
      if (!navigator.requestMediaKeySystemAccess) { state.drm[name] = 'no EME'; return }
      state.drm[name] = '...'
      navigator.requestMediaKeySystemAccess(id, conf).then(() => { state.drm[name] = 'yes' }, e => { state.drm[name] = 'no (' + clean(e.name || e) + ')' })
    })
  }
  function booted() {
    // The app's router sets a "#/..." route with its first screen. (A hidden splash proves nothing: a stuck app hides it too.)
    return location.hash.length > 1 && !!document.querySelector('canvas')
  }

  // ---------------------------------------------------------------- UI
  const CSS = '#mm-root{position:fixed;left:0;top:0;width:100%;height:100%;z-index:2147483647;pointer-events:none;font:2.6vh/1.35 sans-serif;color:#fff}'
    + '#mm-root>div{position:absolute;box-sizing:border-box;display:none}#mm-root>div.on{display:block}'
    + '#mm-dim{left:0;top:0;width:100%;height:100%;background:#000}'
    + '#mm-menu{right:4vh;top:6vh;width:72vh;max-height:88vh;padding:3vh;background:rgba(20,16,31,.96);border:.2vh solid #5b4a8a;border-radius:2vh}'
    + '#mm-menu h1{font-size:3.4vh;margin:0 0 .4vh;font-weight:700}#mm-menu .sub{color:#b9b0d6;font-size:2.1vh;margin-bottom:1.6vh}'
    + '#mm-menu .row{display:flex;justify-content:space-between;padding:1.05vh 1.6vh;border-radius:1vh}#mm-menu .row.sel{background:#7c4dff}'
    + '#mm-menu .val{color:#d9ceff;margin-left:3vh;text-align:right}#mm-menu .sel .val{color:#fff}#mm-menu .hint{color:#b9b0d6;font-size:2.1vh;margin-top:1.4vh;min-height:5.7vh}'
    + '#mm-diag{left:4vh;top:4vh;width:124vh;max-height:94vh;overflow:hidden;padding:2vh 3vh;background:rgba(0,0,0,.94);border:.2vh solid #888;border-radius:1.6vh;font-size:2.35vh}'
    + '#mm-diag b{display:inline-block;width:20vh;color:#9fd0ff;font-weight:400;vertical-align:top}#mm-diag span{display:inline-block;width:97vh;word-wrap:break-word}#mm-diag .bad{color:#ff9d8a}#mm-diag .good{color:#9df0a8}'
    + '#mm-toast{left:50%;bottom:12vh;transform:translateX(-50%);padding:1.6vh 3.4vh;background:rgba(20,16,31,.94);border-radius:4vh;font-size:3vh;white-space:nowrap}'
    + '#mm-clock{right:4vh;top:3vh;font-size:3.2vh;text-shadow:0 0 .8vh #000}#mm-stats{left:3vh;bottom:3vh;padding:1.2vh 2vh;background:rgba(0,0,0,.69);border-radius:1vh;font-size:2.2vh;white-space:pre}'
  const ui = {}
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e }
  function ensureUi() {
    if (ui.root && document.contains(ui.root)) return true
    if (!document.body) return false
    if (!ui.root) {
      ui.root = el('div'); ui.root.id = 'mm-root'
      const style = el('style', '', CSS); ui.root.appendChild(style);
      ['dim', 'clock', 'stats', 'diag', 'toast', 'menu'].forEach(n => { ui[n] = el('div'); ui[n].id = 'mm-' + n; ui.root.appendChild(ui[n]) })
    }
    document.body.appendChild(ui.root)
    return true
  }
  function show(name, on) { if (ensureUi()) ui[name].className = on ? 'on' : '' }
  let toastTimer = 0
  function toast(text) {
    if (!ensureUi()) return
    ui.toast.textContent = text
    show('toast', true)
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => show('toast', false), 2600)
  }
  function removeModalLayer() {
    const n = document.getElementById('layer-root-modal')
    if (!n) return toast('No #layer-root-modal on the page')
    n.parentNode.removeChild(n)
    toast('Removed #layer-root-modal')
  }

  // ---- diagnostics panel
  let diagOpen = false, diagAuto = false
  function diagLines() {
    const h = hooksNow(), v = videoOf(current), k = state.lastSkip, sh = state.shims, d = state.drm
    const ok = Object.keys(h).filter(k => h[k] === 'ok'), bad = Object.keys(h).filter(k => h[k] === 'missing' || h[k] === 'failed'), wait = Object.keys(h).filter(k => h[k] === 'waiting')
    let video = 'none yet'
    if (v) {
      const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : {}
      video = (v.paused ? 'paused' : 'playing') + ' ready=' + v.readyState + ' ' + v.videoWidth + 'x' + v.videoHeight + ' ' + v.playbackRate + 'x'
        + (v.muted ? ' muted' : '') + ' dropped ' + (q.droppedVideoFrames || 0) + (current.live ? ' live' : '') + (current.ad ? ' IN AD' : '')
    }
    const up = Math.round((Date.now() - T0) / 1000)
    const api = !window.tizen ? 'tizen missing' : !window.webapis ? 'webapis missing' : 'tizen + webapis'
    return [
      ['Max mod', VERSION + '  (up ' + up + ' s)'],
      ['App start', state.booted ? 'OK' : (up < 20 ? 'starting...' : 'NOT STARTED: ' + bootReason()), state.booted ? 'good' : 'bad'],
      ['Hooks found', ok.join(', ') || 'none', ok.length ? 'good' : ''],
      ['Hooks missing', bad.join(', ') || 'none', bad.length ? 'bad' : 'good'],
      ['Hooks waiting', wait.length ? wait.join(', ') + ' (load with first video)' : 'none'],
      ['Remote keys', state.keyMap === 'app' ? "app's own map" : /^added/.test(state.keyMap) ? 'added by mod' : window.tizen ? 'not read yet' : 'translated by mod'],
      ['Shims / API', (sh.join(', ') || 'none') + ' / ' + api],
      ['DRM', 'PlayReady ' + (d.PlayReady || '?') + ', PlayReady recommendation ' + (d.PlayReadyRec || '?') + ', Widevine ' + (d.Widevine || '?')],
      ['Video', video],
      ['Formats', 'audio ' + (state.codecs.audio || '?') + ', video ' + (state.codecs.video || '?') + ', ' + (state.encrypted || (v && v.mediaKeys) ? 'encrypted' : 'not encrypted')],
      ['Last skip', k ? k.kind + ' ' + (k.from / 1000).toFixed(1) + ' to ' + (k.to / 1000).toFixed(1) + ' s, ' + Math.round((Date.now() - k.at) / 1000) + ' s ago: ' + k.result : 'none', k && k.failed ? 'bad' : ''],
      ['Media error', (state.mediaError || 'none').slice(0, 120), state.mediaError ? 'bad' : ''],
      ['Player error', (state.playerError || 'none').slice(0, 120), state.playerError ? 'bad' : ''],
      ['JS error', (state.jsError || 'none').slice(0, 120), state.jsError ? 'bad' : ''],
      ['Skipped', 'ads ' + state.adsSkipped + ', intros etc. ' + state.segmentsSkipped + ', ads muted ' + state.fallbackUsed + ' (method: ' + cfg.skipMethod + '), delayed ' + state.delayed + ', retried ' + state.retried],
      ['Speed', cfg.speed + 'x' + (state.rateNote ? ' - ' + state.rateNote : ''), state.rateNote ? 'bad' : '']
    ]
  }
  function bootReason() {
    if (state.loadError) return state.loadError
    if (navigator.onLine === false) return 'TV is offline'
    if (state.jsError) return state.jsError
    if (state.hooks.chunks !== 'ok') return 'app scripts did not run'
    return 'scripts ran but no screen appeared'
  }
  // Player code is always loaded by the time a video has played (the start-up splash aside), so a hook still waiting then has been lost.
  function hooksNow() {
    const h = Object.assign({}, state.hooks)
    if (h.chunks !== 'ok' && document.readyState === 'complete') h.chunks = 'missing'
    if (state.videoSeen) ['adBreaks', 'adState', 'player'].forEach(k => { if (h[k] === 'waiting') h[k] = 'missing' })
    return h
  }
  const drawDiag = guard('diag', function () {
    if (!diagOpen || !ensureUi()) return
    ui.diag.textContent = ''
    diagLines().forEach(l => { const r = el('div'); r.appendChild(el('b', '', l[0])); r.appendChild(el('span', l[2] || '', l[1])); ui.diag.appendChild(r) })
    ui.diag.appendChild(el('div', '', 'Close: ChannelDown or Blue'))
  })
  function setDiag(on, auto) { diagOpen = on; diagAuto = !!auto; if (on) probeDrm(); show('diag', on); drawDiag() }

  // ---- menu
  const SKIP = [['auto', 'Auto skip'], ['app', "Ask (app's button)"]]
  const onOff = [[true, 'On'], [false, 'Off']]
  const pick = (key, label, options, hint) => ({
    label: label, hint: hint, value: () => (options.filter(o => o[0] === cfg[key])[0] || ['', String(cfg[key])])[1],
    move: d => { let i = options.map(o => o[0]).indexOf(cfg[key]); i = (i + d + options.length) % options.length; setCfg(key, options[i][0]) }
  })
  const sub = (label, page) => ({ label: label, value: () => '›', enter: () => openPage(page) })
  function adStatus() {
    const h = hooksNow(), jump = cfg.skipMethod === 'jump', state3 = h.adState === 'ok' && h.player === 'ok', LOST = 'NOT connected: this app version changed, so ads are left alone.'
    if (h.chunks === 'missing') return LOST
    if ([h.adBreaks, h.adState, h.player].every(x => x === 'waiting')) return 'Ready. Connects when the first video loads.'
    if ([h.adBreaks, h.adState, h.player].some(x => x === 'waiting') && !state.videoSeen) return 'Connecting to the player...'
    if (state3 && (h.adBreaks === 'ok' || !jump)) return 'Connected to the player.'
    if (state3) return 'Partly connected: breaks are skipped just after they start.'
    if (h.adBreaks === 'ok' && jump) return 'Partly connected: ad breaks are skipped, but ' + (h.player === 'ok' ? '' : 'speed, ') + 'intro skipping and muting do not work.'
    if (h.adBreaks === 'ok') return 'Partly connected: fast-forward does not work in this app version. Set Skip method to Jump.'
    return LOST
  }
  const PAGES = {
    main: {
      title: 'HBO Max mod', sub: () => 'v' + VERSION + ' · ' + adStatus(), items: () => [
        { label: 'Playback speed', value: () => cfg.speed + 'x', hint: 'Left / Right to change, OK for normal speed. Not used on live streams or short previews.', move: d => setSpeed(cfg.speed + d * cfg.speedStep), enter: () => setSpeed(1) },
        sub('Ads', 'ads'), sub('Skip intros and recaps', 'segments'), sub('Screen', 'screen'),
        pick('toasts', 'Messages when skipping', onOff),
        pick('speedStep', 'Speed step', [[0.05, '0.05'], [0.1, '0.1'], [0.25, '0.25'], [0.5, '0.5']]),
        { label: 'Remove modal layer', value: () => (document.getElementById('layer-root-modal') ? 'On page' : 'Not shown'), hint: 'Removes #layer-root-modal from the page when it exists. The app may add it back later.', enter: removeModalLayer },
        { label: 'Diagnostics', value: () => (diagOpen ? 'Shown' : 'Hidden'), hint: 'Take a photo of this panel if something does not work.', enter: () => setDiag(!diagOpen), move: () => setDiag(!diagOpen) },
        { label: 'Reset all settings', value: () => '', enter: () => { Object.keys(DEFAULTS).forEach(k => setCfg(k, DEFAULTS[k])); if (current) applyRate(current, true); toast(saveNote('Settings reset')) } }
      ]
    },
    ads: {
      title: 'Ads', sub: adStatus, items: () => [
        pick('skipAds', 'Skip ad breaks', onOff, 'Movies and episodes. Live channels cannot be skipped, only muted.'),
        pick('skipMethod', 'Skip method', [['jump', 'Jump'], ['fast', 'Fast-forward muted']], 'If video or sound fails right after an ad is skipped, choose Fast-forward muted (2x). The mod also changes to it by itself after such an error.'),
        pick('adFallback', 'If a break cannot be skipped', [['fast', 'Mute + 2x'], ['mute', 'Mute'], ['off', 'Do nothing']], 'Only while the app itself reports an ad. Live ads are muted, never sped up.')
      ].concat(state.hooks.pauseAds === 'missing' || state.hooks.pauseAds === 'failed' ? [] : [pick('hidePauseAds', 'Hide ads on the pause screen', onOff)])
    },
    segments: {
      title: 'Skip intros and recaps', sub: () => "Uses the app's own markers. Each is skipped once, so you can rewind.", items: () => [
        pick('skipIntro', 'Intro', SKIP), pick('skipRecap', 'Recap', SKIP), pick('skipPromo', 'Promo', SKIP),
        pick('skipCredits', 'Credits', SKIP, 'Only titles where the app offers to skip credits.')]
    },
    screen: {
      title: 'Screen', sub: () => '', items: () => [
        pick('clock', 'Clock', onOff), pick('clock24', 'Clock format', [[false, '12 hour'], [true, '24 hour']]), pick('clockHidePlaying', 'Hide clock while playing', onOff),
        pick('dim', 'Dim when paused', onOff), pick('dimAfter', 'Dim after', [[30, '30 s'], [60, '1 min'], [120, '2 min'], [300, '5 min']]), pick('dimLevel', 'Dim amount', [[50, '50%'], [70, '70%'], [85, '85%']]),
        pick('stats', 'Playback stats', onOff)]
    }
  }
  let page = null, sel = 0
  const trail = []
  function openPage(name) { if (page) trail.push([page, sel]); page = name; sel = 0; drawMenu() }
  function closeMenu() { page = null; trail.length = 0; show('menu', false); drawClock() }
  function menuBack() { if (trail.length) { const t = trail.pop(); page = t[0]; sel = t[1]; drawMenu() } else closeMenu() }
  const drawMenu = guard('menu', function () {
    if (!page || !ensureUi()) return
    const p = PAGES[page], items = p.items()
    sel = Math.min(sel, items.length - 1)
    ui.menu.textContent = ''
    ui.menu.appendChild(el('h1', '', p.title))
    ui.menu.appendChild(el('div', 'sub', p.sub()))
    items.forEach((it, i) => { const r = el('div', 'row' + (i === sel ? ' sel' : '')); r.appendChild(el('div', '', it.label)); r.appendChild(el('div', 'val', it.value())); ui.menu.appendChild(r) })
    ui.menu.appendChild(el('div', 'hint', items[sel].hint || 'Arrows to move and change, OK to select, Back to return.'))
    show('menu', true)
    drawClock()
  })
  mod.page = () => page

  // ---- remote control. Capture phase on window, so this runs before the app's own (bubbling) handlers.
  const KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, ESC: 27, CH_UP: 427, CH_DOWN: 428, GREEN: 404, BLUE: 406 }
  function onKey(code) { // true = handled, hide from the app
    if (code === KEY.CH_UP || code === KEY.GREEN) { if (page) closeMenu(); else openPage('main'); return true }
    if (code === KEY.CH_DOWN || code === KEY.BLUE) { setDiag(!diagOpen); if (page) drawMenu(); return true }
    if (!page) return false
    const items = PAGES[page].items(), it = items[sel]
    switch (code) {
      case KEY.UP: sel = (sel + items.length - 1) % items.length; break
      case KEY.DOWN: sel = (sel + 1) % items.length; break
      case KEY.LEFT: if (it.move) it.move(-1); break
      case KEY.RIGHT: if (it.move) it.move(1); else if (it.enter && it.value() === '›') { it.enter(); return true } break
      case KEY.ENTER: if (it.enter) it.enter(); else it.move(1); break
      case KEY.BACK: case KEY.ESC: menuBack(); return true
      default: return false
    }
    drawMenu()
    return true
  }
  const safeKey = guard('key', onKey)
  let lastKey = Date.now()
  let sawKeyup = false // some remotes send no keyup; then only presses closer together than a finger can manage are a held key
  const held = {} // keys that are down: { own: we handled it, at: last keydown, as: code it was translated to }
  const ours = new WeakSet() // events we made ourselves
  function stop(e) { e.preventDefault(); e.stopImmediatePropagation() }
  // Only if the app read its key map before we could complete it (late injection): send the computer key it does know.
  function translate(e, h) {
    if (!h || state.keyMap || window.tizen) return
    const code = e.keyCode || e.which
    if (!h.as && e.type === 'keydown') {
      const v = videoOf(current)
      if (code === KEY.BACK) h.as = 8
      else if (code === 10252 || (code === 415 && (!v || v.paused)) || (code === 19 && (!v || !v.paused))) h.as = 32
    }
    if (!h.as) return
    stop(e)
    const copy = new KeyboardEvent(e.type, { bubbles: true, cancelable: true, repeat: e.repeat, key: h.as === 8 ? 'Backspace' : ' ' });
    ['keyCode', 'which'].forEach(n => Object.defineProperty(copy, n, { value: h.as }))
    ours.add(copy);
    (e.target || document).dispatchEvent(copy)
  }
  window.addEventListener('keydown', guard('keydown', e => {
    if (ours.has(e)) return
    const code = e.keyCode || e.which, was = held[code], now = lastKey = Date.now()
    let own
    if (e.repeat || (was && now - was.at < (sawKeyup ? 700 : 200))) { // held down: only arrows repeat, and the app never sees the rest of a press that was ours
      own = !!was && was.own
      if (own && page && code >= KEY.LEFT && code <= KEY.DOWN) safeKey(code)
    } else own = !!safeKey(code)
    const h = held[code] = { own: own, at: now, as: was && was.as }
    if (own) stop(e); else translate(e, h)
  }), true)
  window.addEventListener('keyup', guard('keyup', e => {
    if (ours.has(e)) return
    const code = e.keyCode || e.which, h = held[code]
    sawKeyup = true
    delete held[code]
    if (h && h.own) stop(e); else translate(e, h)
  }), true);
  // TizenBrew registers these before opening the page; repeat in case registration does not survive the navigation.
  ['ChannelUp', 'ChannelDown', 'ColorF1Green', 'ColorF3Blue', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaRewind', 'MediaFastForward', 'MediaStop']
    .forEach(k => { try { window.tizen.tvinputdevice.registerKey(k) } catch (e) { /* already registered or not on this remote */ } })

  // ---- one slow ticker for everything that needs time
  let pausedSince = 0
  const drawClock = guard('clock', function () {
    const v = videoOf(current), playing = !!v && !v.paused && !v.ended
    if (cfg.clock && !page && !(playing && cfg.clockHidePlaying)) { // the menu opens over the same corner
      show('clock', true)
      ui.clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !cfg.clock24 })
    } else if (ui.clock && ui.clock.className) show('clock', false)
  })
  const tick = guard('tick', function () {
    if (!state.videoSeen) state.videoSeen = Array.prototype.some.call(document.querySelectorAll('video'), x => x.currentTime > 0 && !x.paused && x.id !== 'splash-video' && !(x.closest && x.closest('#splash-video-container')))
    if (!state.booted && booted()) { state.booted = true; if (diagAuto) setDiag(false) }
    if (!state.booted && !diagOpen && !state.warned && Date.now() - T0 > 20000) { state.warned = true; setDiag(true, true) }
    if (diagOpen) drawDiag()
    const v = videoOf(current)
    checkJump(current)
    fixLate()
    drawClock()
    if (page) ui.menu.querySelector('.sub').textContent = PAGES[page].sub()
    if (v && v.paused && !v.ended && v.readyState > 1) pausedSince = pausedSince || Date.now(); else pausedSince = 0
    const dim = cfg.dim && pausedSince && !page && Date.now() - Math.max(pausedSince, lastKey) > cfg.dimAfter * 1000
    if (dim) { show('dim', true); ui.dim.style.opacity = cfg.dimLevel / 100 } else if (ui.dim && ui.dim.className) show('dim', false)
    if (cfg.stats && v) {
      const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : {}
      let ahead = 0
      for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) > v.currentTime) ahead = v.buffered.end(i) - v.currentTime
      show('stats', true)
      ui.stats.textContent = v.videoWidth + 'x' + v.videoHeight + '  ' + v.playbackRate + 'x  buffer ' + ahead.toFixed(1) + ' s\nframes ' + (q.totalVideoFrames || 0) + ', dropped ' + (q.droppedVideoFrames || 0) + '\nad breaks skipped ' + state.adsSkipped
    } else if (ui.stats && ui.stats.className) show('stats', false)
  })
  setInterval(tick, 1000)
})()
