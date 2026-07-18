// Calm coach voice. speak(text) queues lines so they never overlap.
// Tries POST /api/tts (ElevenLabs on the backend); 200 → play the mp3 blob,
// 204 or any failure → browser speechSynthesis at a slow, calm rate.

const queue = []
let playing = false

export function speak(text) {
  if (!text) return
  queue.push(text)
  pump()
}

async function pump() {
  if (playing) return
  playing = true
  while (queue.length > 0) {
    const text = queue.shift()
    try {
      await speakOnce(text)
    } catch (err) {
      console.warn('[coach] failed to speak line:', err)
    }
  }
  playing = false
}

async function speakOnce(text) {
  try {
    const res = await fetch('/api/tts', {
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
    const done = () => {
      URL.revokeObjectURL(url)
      resolve()
    }
    audio.onended = done
    audio.onerror = done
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
