// Pure session-summarising logic, shared by the Atlas mirror (mongo.js) and the
// JSONL fallback (history.js). No I/O, no deps — so both paths agree exactly.

// ---- STRESS SCORE WEIGHTS (tune live) --------------------------------------
// A 0..100 composite: "how hard was this subject on your body and attention?"
// Each term is normalised to 0..1 against the reference below, clamped, then
// blended by weight. Higher = more stressful.
export const STRESS_WEIGHTS = {
  bpm: 0.40,        // avg bpm above baseline, saturating at BPM_SPAN over it
  stressEvents: 0.25, // stress events per hour, saturating at STRESS_PER_HOUR_MAX
  phoneGrabs: 0.20,   // phone grabs per hour, saturating at GRABS_PER_HOUR_MAX
  sentiment: 0.15,    // how negative the reflections were (-1..1 -> 1..0)
};
export const BPM_BASELINE = 70;          // resting reference
export const BPM_SPAN = 30;              // +30bpm over baseline = maxed out
export const STRESS_PER_HOUR_MAX = 6;
export const GRABS_PER_HOUR_MAX = 10;

const clamp01 = (n) => Math.max(0, Math.min(1, n));
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * 0..100. Weighted blend of avg BPM over baseline, stress events/hour, phone
 * grabs/hour and negative reflection sentiment.
 */
export function stressScore({ avgBpm, stressEvents = 0, phoneGrabs = 0, avgSentiment = null, totalFocusMs = 0 }) {
  const hours = Math.max(totalFocusMs / 3600000, 1 / 60); // floor at 1 min, no divide-by-zero
  const w = STRESS_WEIGHTS;
  let score = 0;
  let used = 0;
  if (typeof avgBpm === 'number') {
    score += w.bpm * clamp01((avgBpm - BPM_BASELINE) / BPM_SPAN);
    used += w.bpm;
  }
  score += w.stressEvents * clamp01(stressEvents / hours / STRESS_PER_HOUR_MAX);
  used += w.stressEvents;
  score += w.phoneGrabs * clamp01(phoneGrabs / hours / GRABS_PER_HOUR_MAX);
  used += w.phoneGrabs;
  if (typeof avgSentiment === 'number') {
    score += w.sentiment * clamp01((1 - avgSentiment) / 2);
    used += w.sentiment;
  }
  return used > 0 ? Math.round((score / used) * 100) : 0;
}

/**
 * Fold a session's raw journal events into the session document shape.
 * `subject` comes from a {type:'goal',text} event if one exists (another lane
 * owns that message), else the first memo, else "untitled".
 */
export function summarise(sessionId, events) {
  const startedAt = Number(sessionId) || events[0]?.ts || null;
  let endedAt = null;
  let goal = null;
  const bpms = [];
  const rrs = [];
  const hrvs = [];
  const reflections = [];
  const memos = [];
  const offtask = [];
  const states = [];
  let phoneGrabs = 0;
  let stressEvents = 0;
  // Presage face-presence accountability (desk-mode SmartSpectra webcam).
  let awayCount = 0;
  let awaySeconds = 0;

  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    switch (e.type) {
      case 'session':
        if (e.action === 'end') endedAt = e.ts ?? endedAt;
        break;
      case 'goal':
        if (e.text) goal = String(e.text);
        break;
      case 'phoneGrab':
        phoneGrabs = typeof e.count === 'number' ? e.count : phoneGrabs + 1;
        break;
      case 'stress':
        stressEvents += 1;
        if (typeof e.bpm === 'number') bpms.push(e.bpm);
        break;
      case 'bpm':
        if (typeof e.bpm === 'number') bpms.push(e.bpm);
        if (typeof e.rr === 'number') rrs.push(e.rr);
        if (typeof e.hrv === 'number') hrvs.push(e.hrv);
        break;
      case 'presence':
        if (e.state === 'away') awayCount += 1;
        else if (e.state === 'present' && typeof e.awaySeconds === 'number') {
          awaySeconds += e.awaySeconds;
        }
        break;
      case 'memo':
        memos.push({ text: String(e.text ?? ''), ts: e.ts ?? null });
        break;
      case 'reflection':
        reflections.push({
          text: String(e.text ?? ''),
          sentiment: typeof e.sentiment === 'number' ? e.sentiment : null,
          provider: e.provider ?? null,
          ts: e.ts ?? null,
        });
        break;
      case 'offtask':
        offtask.push({ app: e.app ?? null, url: e.url ?? null, ts: e.ts ?? null });
        break;
      case 'state':
        states.push({ state: e.to ?? e.state ?? null, ts: e.ts ?? null });
        break;
      default:
        break;
    }
  }

  const lastTs = events.length ? events[events.length - 1].ts : startedAt;
  const end = endedAt ?? lastTs ?? startedAt;
  const durationMs = startedAt && end ? Math.max(0, end - startedAt) : 0;
  const subject = (goal || memos[0]?.text || '').trim().slice(0, 60) || 'untitled';

  return {
    _id: String(sessionId),
    startedAt,
    endedAt,
    subject,
    goal,
    durationMs,
    phoneGrabs,
    bpm: {
      avg: bpms.length ? Math.round(avg(bpms)) : null,
      max: bpms.length ? Math.max(...bpms) : null,
      min: bpms.length ? Math.min(...bpms) : null,
      samples: bpms.length,
    },
    rr: { avg: rrs.length ? Math.round(avg(rrs)) : null, samples: rrs.length },
    hrv: { avg: hrvs.length ? Number(avg(hrvs).toFixed(1)) : null, samples: hrvs.length },
    stressEvents,
    // Presage face-presence accountability — kept distinct from stressScore
    // on purpose: "this subject stresses you" and "this subject makes you
    // wander off" are different, both actionable signals.
    awayCount,
    awaySeconds,
    reflections,
    memos,
    offtask,
    states,
  };
}

/** Per-subject aggregates across session docs, sorted by stressScore desc. */
export function subjectStats(sessions) {
  const by = new Map();
  for (const s of sessions) {
    const key = s.subject || 'untitled';
    if (!by.has(key)) {
      by.set(key, {
        subject: key, sessions: 0, totalFocusMs: 0, phoneGrabs: 0, stressEvents: 0,
        totalAwayCount: 0, totalAwaySeconds: 0,
        _bpm: [], _sent: [], _rr: [], _hrv: [], maxBpm: null,
      });
    }
    const a = by.get(key);
    a.sessions += 1;
    a.totalFocusMs += s.durationMs || 0;
    a.phoneGrabs += s.phoneGrabs || 0;
    a.stressEvents += s.stressEvents || 0;
    a.totalAwayCount += s.awayCount || 0;
    a.totalAwaySeconds += s.awaySeconds || 0;
    if (typeof s.bpm?.avg === 'number') a._bpm.push(s.bpm.avg);
    if (typeof s.bpm?.max === 'number') a.maxBpm = Math.max(a.maxBpm ?? 0, s.bpm.max);
    if (typeof s.rr?.avg === 'number') a._rr.push(s.rr.avg);
    if (typeof s.hrv?.avg === 'number') a._hrv.push(s.hrv.avg);
    for (const r of s.reflections || []) {
      if (typeof r.sentiment === 'number') a._sent.push(r.sentiment);
    }
  }
  return [...by.values()]
    .map(({ _bpm, _sent, _rr, _hrv, ...a }) => {
      const avgBpm = _bpm.length ? Math.round(avg(_bpm)) : null;
      const avgSentiment = _sent.length ? Number(avg(_sent).toFixed(2)) : null;
      const avgRr = _rr.length ? Math.round(avg(_rr)) : null;
      const avgHrv = _hrv.length ? Number(avg(_hrv).toFixed(1)) : null;
      return {
        ...a,
        avgBpm,
        avgSentiment,
        avgRr,
        avgHrv,
        stressScore: stressScore({
          avgBpm,
          stressEvents: a.stressEvents,
          phoneGrabs: a.phoneGrabs,
          avgSentiment,
          totalFocusMs: a.totalFocusMs,
        }),
      };
    })
    .sort((x, y) => y.stressScore - x.stressScore);
}
