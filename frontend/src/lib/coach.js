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
  pump()
}

/** Cut the coach off: drop queued lines and silence the one playing now.
 *  Called when a breathe session ends so calm lines don't leak into rampage. */
export function stopSpeaking() {
  queue.length = 0
  if ('speechSynthesis' in window) speechSynthesis.cancel()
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
  while (queue.length > 0) {
    const text = queue.shift()
    try {
      await speakOnce(text)
    } catch (err) {
      console.warn('[coach] failed to speak line:', err)
    }
  }
  playing = false
  setSpeaking(false)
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
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    currentAudio = audio
    const done = () => {
      if (currentAudio === audio) currentAudio = null
      URL.revokeObjectURL(url)
      resolve()
    }
    audio.onended = done
    audio.onerror = done
    audio.onpause = done // stopSpeaking() pauses us — resolve so the pump exits
    audio.play().catch(done)
  })
}

function speakBrowser(text) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) {
      console.warn('[coach] no speechSynthesis available; line skipped:', text)
      resolve()
      return
    }
    const u = new SpeechSynthesisUtterance(text)
    u.rate = 0.82 // slow and calm
    u.pitch = 0.95
    u.onend = resolve
    u.onerror = resolve
    speechSynthesis.speak(u)
  })
}
