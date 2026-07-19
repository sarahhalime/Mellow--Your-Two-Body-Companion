// Calm coach voice. speak(text) queues lines so they never overlap.
// Tries POST /api/tts (ElevenLabs on the backend); 200 → play the mp3 blob,
// 204 or any failure → browser speechSynthesis at a slow, calm rate.
import { authFetch } from './authFetch.js'

const queue = []
let playing = false
let currentAudio = null

// Lets VoiceCommand.jsx duck its "hey mellow" wake mic while Mellow is
// talking, so it never hears (and reacts to) its own voice.
const speakingListeners = new Set()
let speaking = false
function setSpeaking(v) {
  if (speaking === v) return
  speaking = v
  for (const cb of speakingListeners) {
    try { cb(v) } catch (err) { console.warn('[coach] speaking listener failed:', err) }
  }
}
/** cb(isSpeaking:boolean) on every transition. Returns an unsubscribe fn. */
export function onSpeakingChange(cb) {
  speakingListeners.add(cb)
  return () => speakingListeners.delete(cb)
}

export function speak(text) {
  if (!text) return
  queue.push(text)
  // A cue that arrives two phases late is worse than one that never arrives —
  // drop the oldest rather than narrating the past.
  while (queue.length > 2) queue.shift()
  pump()
}

/** Drop queued lines WITHOUT touching the speech engine. Chrome wedges if you
 *  cancel() and speak() in quick succession — after that nothing speaks again
 *  until reload — so callers that only want to clear a backlog use this. */
export function clearQueue() {
  queue.length = 0
}

/** Cut the coach off: drop queued lines and silence the one playing now.
 *  Called when a breathe session ends so calm lines don't leak into rampage. */
export function stopSpeaking() {
  queue.length = 0
  if ('speechSynthesis' in window) {
    speechSynthesis.cancel()
    // Chrome can leave the synth paused/wedged after a cancel; resume() is a
    // no-op when it isn't, and rescues it when it is.
    try { speechSynthesis.resume() } catch { /* not supported — fine */ }
  }
  if (currentAudio) {
    currentAudio.pause()
    currentAudio.src = ''
    currentAudio = null
  }
  setSpeaking(false)
}

async function pump() {
  if (playing) return
  playing = true
  setSpeaking(true)
  try {
    while (queue.length > 0) {
      const text = queue.shift()
      try {
        await speakOnce(text)
      } catch (err) {
        console.warn('[coach] failed to speak line:', err)
      }
    }
  } finally {
    playing = false // must release even if something above throws
    setSpeaking(false)
  }
}

async function speakOnce(text) {
  try {
    const res = await authFetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    if (res.status === 200) {
      const blob = await res.blob()
      await playBlob(blob)
      return
    }
    // 204 = backend has no TTS key — expected keyless mode, fall through
  } catch {
    // backend down — fall through to browser voice
  }
  await speakBrowser(text)
}

function playBlob(blob) {
  const url = URL.createObjectURL(blob)
  const audio = new Audio(url)
  currentAudio = audio
  return withTimeout((finish) => {
    const done = () => {
      if (currentAudio === audio) currentAudio = null
      URL.revokeObjectURL(url)
      finish()
    }
    audio.onended = done
    audio.onerror = done
    audio.onpause = done // stopSpeaking() pauses us — resolve so the pump exits
    audio.play().catch(done)
    // a loaded clip knows its own length; fall back to the estimate until then
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration)) {
        setTimeout(done, audio.duration * 1000 + 1200)
      }
    }
  }, 15000)
}

// Chrome's speechSynthesis regularly fails to fire `onend` (after a cancel(), or
// on the first utterance after load). Without a watchdog that hung this promise
// forever, which blocked the pump's await — so ONE missed event silenced the
// coach for the rest of the session. Every wait is now bounded.
function withTimeout(fn, ms) {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    fn(finish)
  })
}

// ~13 chars/sec at rate 0.82, plus headroom; capped so nothing waits absurdly long.
function estimateMs(text) {
  return Math.min(12000, 1500 + text.length * 90)
}

function speakBrowser(text) {
  if (!('speechSynthesis' in window)) {
    console.warn('[coach] no speechSynthesis available; line skipped:', text)
    return Promise.resolve()
  }
  return withTimeout((done) => {
    const u = new SpeechSynthesisUtterance(text)
    u.rate = 0.82 // slow and calm
    u.pitch = 0.95
    u.onend = done
    u.onerror = done
    speechSynthesis.speak(u)
  }, estimateMs(text))
}
