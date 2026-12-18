/* ============================================================
   Giraffe Studio — real in-browser recording, live transcript,
   EN/AF translation, live notes, history, sharing and invites.
   ============================================================ */

(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);

  const CHUNK_SECONDS = 6;
  const TARGET_RATE = 16000;
  const CHUNK_FRAMES = CHUNK_SECONDS * TARGET_RATE;
  const MIN_FINAL_FRAMES = Math.floor(0.7 * TARGET_RATE);
  const SILENCE_RMS = 0.006;
  const LANG_NAMES = { en: "English", af: "Afrikaans" };

  const SPEAKER_META = {
    me: { label: "Me", role: "Microphone", initials: "M", color: "linear-gradient(135deg,#EF6E4C,#F58D4B)" },
    them: { label: "Them", role: "Computer audio", initials: "T", color: "linear-gradient(135deg,#2E8F7B,#46B39C)" },
    speaker: { label: "Speaker", role: "Meeting audio", initials: "S", color: "linear-gradient(135deg,#7D6AD6,#A08EF0)" },
  };

  const el = {
    app: $("#app"),
    meetingTitle: $("#meetingTitle"),
    meetingSubtitle: $("#meetingSubtitle"),
    statusPill: $("#statusPill"),
    consentLine: $("#consentLine"),
    timer: $("#timer"),
    liveBadge: $("#liveBadge"),
    wave: $("#wave"),
    recBtn: $("#recBtn"),
    recTitle: $("#recTitle"),
    recHint: $("#recHint"),
    stopBtn: $("#stopBtn"),
    cancelBtn: $("#cancelBtn"),
    shareAudio: $("#shareAudio"),
    captureOptionHint: $("#captureOptionHint"),
    sourceLang: $("#sourceLang"),
    targetLang: $("#targetLang"),
    swapBtn: $("#swapBtn"),
    langPair: $("#langPair"),
    mascotMini: $("#mascotMini"),
    tipText: $("#tipText"),
    aiChip: $("#aiChip"),
    notesBody: $("#notesBody"),
    notesEmpty: $("#notesEmpty"),
    summaryList: $("#summaryList"),
    decisionsList: $("#decisionsList"),
    actionsList: $("#actionsList"),
    transcriptBody: $("#transcriptBody"),
    transcriptEmpty: $("#transcriptEmpty"),
    finishedBar: $("#finishedBar"),
    openHistoryBtn: $("#openHistoryBtn"),
    newMeetingBtn: $("#newMeetingBtn"),
    viewRecorder: $("#viewRecorder"),
    viewHistory: $("#viewHistory"),
    viewInvites: $("#viewInvites"),
    navInvites: $("#navInvites"),
    historyList: $("#historyList"),
    meetingDetail: $("#meetingDetail"),
    detailEmpty: $("#detailEmpty"),
    createInviteBtn: $("#createInviteBtn"),
    inviteList: $("#inviteList"),
    newMeetingFromHistory: $("#newMeetingFromHistory"),
    toast: $("#toast"),
    userName: $("#userName"),
    userEmail: $("#userEmail"),
    userAvatar: $("#userAvatar"),
    logoutBtn: $("#logoutBtn"),
    usageAiText: $("#usageAiText"),
    usageAiBar: $("#usageAiBar"),
    usageStorageText: $("#usageStorageText"),
    usageStorageBar: $("#usageStorageBar"),
  };

  // ---------------- State ----------------
  let currentUser = null;
  let captureState = "idle"; // idle | recording | paused | finishing | done
  let elapsedMs = 0;
  let lastTick = performance.now();
  let timerInterval = null;
  let currentMeeting = null;
  let currentSegments = [];
  let currentNotes = emptyNotes();
  let session = null;
  let micLevel = 0;
  let smoothLevel = 0;
  let queue = [];
  let queueBusy = false;
  let queueWaiters = [];
  let sessionGeneration = 0;
  let activeChunkController = null;
  let lastToastMessage = "";
  let lastToastAt = 0;
  let historyData = [];
  let selectedMeetingId = null;
  let selectedMeetingPayload = null;

  function emptyNotes() {
    return { summary: [], decisions: [], actions: [] };
  }

  // ---------------- API helper ----------------
  async function api(path, options = {}) {
    const opts = { credentials: "same-origin", ...options };
    if (opts.body && typeof opts.body === "string" && !opts.headers) {
      opts.headers = { "content-type": "application/json" };
    }
    const res = await fetch(path, opts);
    if (res.status === 401) {
      location.href = "/login.html";
      throw Object.assign(new Error("Signed out"), { status: 401 });
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data?.code;
      throw err;
    }
    return data;
  }

  // ---------------- Formatting ----------------
  function pad(n) {
    return String(n).padStart(2, "0");
  }
  function formatDuration(ms) {
    const total = Math.floor(Math.max(0, ms) / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }
  function formatClock(ms) {
    return formatDuration(ms);
  }
  function formatDate(sec) {
    if (!sec) return "";
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(sec * 1000));
  }
  function formatTimeOnly(date = new Date()) {
    return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
  }
  function defaultTitle() {
    const d = new Date();
    const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(d);
    return `Meeting · ${day}, ${formatTimeOnly(d)}`;
  }
  function expiryLabel(expiresAt) {
    if (!expiresAt) return "";
    const left = expiresAt - Math.floor(Date.now() / 1000);
    if (left <= 0) return "Expiring now";
    if (left < 3600) return "Expires < 1h";
    const days = Math.ceil(left / 86400);
    return `Expires in ${days} day${days === 1 ? "" : "s"}`;
  }
  function escapeText(value) {
    return value == null ? "" : String(value);
  }
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ---------------- Toast ----------------
  function showToast(message, duration = 3200) {
    el.toast.textContent = message;
    el.toast.classList.add("is-visible");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.toast.classList.remove("is-visible"), duration);
  }
  function toastOnce(message, options = {}) {
    const now = Date.now();
    if (message === lastToastMessage && now - lastToastAt < (options.cooldown || 15000)) return;
    lastToastMessage = message;
    lastToastAt = now;
    showToast(message, options.duration || 3600);
  }

  // ---------------- Voice / capture ----------------
  function resampleBuffer(input, fromRate, toRate) {
    if (fromRate === toRate) return input;
    const ratio = fromRate / toRate;
    const outLength = Math.max(1, Math.floor(input.length / ratio));
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const a = input[i0] || 0;
      const b = input[Math.min(i0 + 1, input.length - 1)] || a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function rmsOf(samples) {
    if (!samples.length) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / samples.length);
  }

  function encodeWav(samples) {
    const dataLength = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataLength);
    const view = new DataView(buffer);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + dataLength, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, TARGET_RATE, true);
    view.setUint32(28, TARGET_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, dataLength, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Uint8Array(buffer);
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(binary);
  }

  function combineFrames(parts, totalFrames) {
    const out = new Float32Array(totalFrames);
    let offset = 0;
    for (const part of parts) {
      const take = Math.min(part.length, totalFrames - offset);
      out.set(take === part.length ? part : part.subarray(0, take), offset);
      offset += take;
      if (offset >= totalFrames) break;
    }
    return out;
  }

  function createCapture(context, stream, speaker) {
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const sink = context.createGain();
    sink.gain.value = 0;

    const capture = {
      speaker,
      source,
      processor,
      sink,
      parts: [],
      frames: 0,
      chunkStartMs: elapsedMs,
      level: 0,
    };

    processor.onaudioprocess = (event) => {
      if (captureState !== "recording") return;
      const raw = event.inputBuffer.getChannelData(0);
      const resampled = resampleBuffer(raw, context.sampleRate, TARGET_RATE);
      // Copy because the input buffer is reused by the browser.
      const copy = new Float32Array(resampled.length);
      copy.set(resampled);
      capture.level = rmsOf(copy);
      micLevel = Math.max(micLevel * 0.6, capture.level);
      capture.parts.push(copy);
      capture.frames += copy.length;

      while (capture.frames >= CHUNK_FRAMES) {
        flushCapture(capture, false);
      }
    };

    source.connect(processor);
    processor.connect(sink);
    sink.connect(context.destination);
    return capture;
  }

  function flushCapture(capture, force) {
    if (capture.frames <= 0) return;
    if (!force && capture.frames < CHUNK_FRAMES) return;
    if (force && capture.frames < MIN_FINAL_FRAMES) {
      capture.parts = [];
      capture.frames = 0;
      return;
    }

    const takeFrames = force ? capture.frames : CHUNK_FRAMES;
    const combined = combineFrames(capture.parts, takeFrames);

    // Keep the leftover frames for the next chunk.
    let remaining = capture.frames - takeFrames;
    if (remaining > 0) {
      const all = combineFrames([...capture.parts], capture.frames);
      capture.parts = [all.slice(takeFrames)];
      capture.frames = remaining;
    } else {
      capture.parts = [];
      capture.frames = 0;
    }

    const durationMs = Math.round((takeFrames / TARGET_RATE) * 1000);
    const startMs = Math.round(capture.chunkStartMs);
    capture.chunkStartMs += durationMs;
    const endMs = startMs + durationMs;

    const level = rmsOf(combined);
    if (level < SILENCE_RMS) return; // skip silence to save free AI neurons

    if (!currentMeeting) return;
    const wav = encodeWav(combined);
    const audioBase64 = bytesToBase64(wav);
    queue.push({
      meetingId: currentMeeting.id,
      speaker: capture.speaker,
      startMs,
      endMs,
      audio: audioBase64,
      generation: session?.generation ?? sessionGeneration,
    });
    pumpQueue();
  }

  async function pumpQueue() {
    if (queueBusy) return;
    queueBusy = true;
    updateUI();

    while (queue.length > 0) {
      const item = queue.shift();
      if (
        !currentMeeting ||
        currentMeeting.id !== item.meetingId ||
        item.generation !== sessionGeneration
      ) {
        continue;
      }
      const controller = new AbortController();
      activeChunkController = controller;
      try {
        const res = await api(`/api/meetings/${item.meetingId}/chunk`, {
          method: "POST",
          body: JSON.stringify(item),
          signal: controller.signal,
        });
        if (item.generation !== sessionGeneration) continue;
        if (res.segment) {
          currentSegments.push(res.segment);
          appendTranscriptSegment(res.segment, true);
        }
        if (res.notesUpdated && res.notes) {
          currentNotes = normalizeNotesClient(res.notes);
          renderNotes(currentNotes);
        }
        if (res.warning) toastOnce(res.warning, { duration: 5000 });
      } catch (err) {
        if (err.name === "AbortError") continue;
        if (item.generation !== sessionGeneration) continue;
        if (err.status === 401) return;
        if (err.code === "AI_LIMIT" || err.status === 429) {
          toastOnce(err.message || "Daily AI allowance reached.", { duration: 6000 });
        } else if (err.code !== "MEETING_ENDED") {
          console.error("Chunk failed", err);
          toastOnce("One part couldn't be transcribed — Giraffe will keep going.");
        }
      } finally {
        if (activeChunkController === controller) activeChunkController = null;
      }
    }

    queueBusy = false;
    updateUI();
    drainQueueWaiters();
  }

  function drainQueueWaiters() {
    if (!queueBusy && queue.length === 0) {
      const waiters = queueWaiters;
      queueWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }

  function waitForQueue() {
    if (!queueBusy && queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => queueWaiters.push(resolve));
  }

  function stopTracks(streams) {
    streams.filter(Boolean).forEach((stream) => {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
    });
  }

  function teardownAudioSession() {
    if (!session) return;
    for (const cap of session.captures || []) {
      try {
        cap.processor.disconnect();
        cap.source.disconnect();
        cap.sink.disconnect();
      } catch {}
    }
    stopTracks(session.streams || []);
    try {
      session.r2Source?.disconnect();
    } catch {}
    if (session.context && session.context.state !== "closed") {
      session.context.close().catch(() => {});
    }
    session = null;
    micLevel = 0;
  }

  async function stopReplayRecorder() {
    const recorder = session?.recorder;
    if (!recorder || recorder.state === "inactive") return null;
    const chunks = session.replayChunks;
    const mime = recorder.mimeType || "audio/webm";
    const blob = await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve(new Blob(chunks, { type: mime }));
      };
      recorder.addEventListener("stop", finish, { once: true });
      try {
        recorder.stop();
      } catch {
        finish();
      }
      setTimeout(finish, 2500);
    });
    return blob && blob.size > 200 ? blob : null;
  }

  // ---------------- Recording flow ----------------
  async function startRecording() {
    if (captureState === "finishing" || captureState === "recording" || captureState === "paused") return;
    if (captureState === "done") resetRecorderView();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("This browser can't access the microphone. Try Chrome or Edge on desktop.");
      return;
    }

    el.recBtn.disabled = true;
    el.recBtn.classList.add("is-busy");

    let micStream = null;
    let tabStream = null;

    // Ask for computer audio first while we still have the click's user activation.
    const wantComputerAudio = el.shareAudio.checked && !!navigator.mediaDevices.getDisplayMedia;
    if (wantComputerAudio) {
      try {
        const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        display.getVideoTracks().forEach((t) => t.stop());
        const audioTracks = display.getAudioTracks();
        if (audioTracks.length > 0) {
          tabStream = new MediaStream(audioTracks);
        } else {
          showToast("No computer audio was shared — continuing with the microphone only.");
        }
      } catch {
        showToast("Computer audio wasn't shared — continuing with the microphone only.");
      }
    }

    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      stopTracks([tabStream]);
      el.recBtn.disabled = false;
      el.recBtn.classList.remove("is-busy");
      showToast(
        err?.name === "NotAllowedError"
          ? "Microphone permission is needed to record."
          : "Could not start the microphone."
      );
      return;
    }

    const sourceLang = el.sourceLang.value === "af" ? "af" : "en";
    const targetLang = el.targetLang.value === "af" ? "af" : "en";
    const title = el.meetingTitle.value.trim() || defaultTitle();

    let created;
    try {
      created = await api("/api/meetings", {
        method: "POST",
        body: JSON.stringify({ title, sourceLang, targetLang }),
      });
    } catch (err) {
      stopTracks([micStream, tabStream]);
      el.recBtn.disabled = false;
      el.recBtn.classList.remove("is-busy");
      showToast(err.message || "Could not start the meeting.");
      return;
    }

    clearRecorderDisplay();
    sessionGeneration += 1;
    const generation = sessionGeneration;
    currentMeeting = created.meeting;
    currentSegments = [];
    currentNotes = emptyNotes();
    elapsedMs = 0;
    lastTick = performance.now();
    el.meetingTitle.value = currentMeeting.title;
    el.sourceLang.value = currentMeeting.sourceLang;
    el.targetLang.value = currentMeeting.targetLang;
    el.meetingSubtitle.textContent = `${formatDate(currentMeeting.startedAt)} · recording`;

    let context;
    try {
      context = new AudioContext({ sampleRate: TARGET_RATE });
    } catch {
      context = new AudioContext();
    }
    if (context.state === "suspended") {
      try {
        await context.resume();
      } catch {}
    }

    const captures = [];
    const mediaDest = context.createMediaStreamDestination();
    const streams = [micStream];
    if (tabStream) streams.push(tabStream);

    const addCapture = (stream, speaker) => {
      const cap = createCapture(context, stream, speaker);
      captures.push(cap);
      try {
        cap.source.connect(mediaDest);
      } catch {}
    };
    addCapture(micStream, tabStream ? "me" : "speaker");
    if (tabStream) addCapture(tabStream, "them");

    let recorder = null;
    let replayChunks = [];
    if (typeof MediaRecorder !== "undefined") {
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
      const mime = candidates.find((m) => {
        try {
          return MediaRecorder.isTypeSupported(m);
        } catch {
          return false;
        }
      });
      try {
        recorder = new MediaRecorder(mediaDest.stream, mime ? { mimeType: mime } : undefined);
        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) replayChunks.push(event.data);
        };
      } catch {
        recorder = null;
      }
    }

    session = {
      context,
      captures,
      streams,
      recorder,
      replayChunks,
      mediaDest,
      captureMode: tabStream ? "mic+tab" : "mic",
      generation,
    };

    if (recorder) {
      try {
        recorder.start();
      } catch {
        session.recorder = null;
      }
    }

    captureState = "recording";
    el.recBtn.disabled = false;
    el.recBtn.classList.remove("is-busy");
    startTimer();
    updateUI();
    fetchUsage();
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function startTimer() {
    if (timerInterval) clearInterval(timerInterval);
    lastTick = performance.now();
    timerInterval = setInterval(() => {
      if (captureState !== "recording") {
        lastTick = performance.now();
        return;
      }
      const now = performance.now();
      elapsedMs += now - lastTick;
      lastTick = now;
      el.timer.textContent = formatDuration(elapsedMs);
    }, 100);
  }

  function pauseRecording() {
    if (captureState !== "recording") return;
    captureState = "paused";
    try {
      session?.recorder?.pause();
    } catch {}
    updateUI();
  }

  function resumeRecording() {
    if (captureState !== "paused") return;
    captureState = "recording";
    lastTick = performance.now();
    try {
      session?.recorder?.resume();
    } catch {}
    updateUI();
  }

  async function endMeeting() {
    if (captureState !== "recording" && captureState !== "paused") return;
    if (!currentMeeting) return;
    if (captureState === "paused") {
      // Resume momentarily so the recorder can flush buffered audio.
      captureState = "recording";
      lastTick = performance.now();
      try {
        session?.recorder?.resume();
      } catch {}
    }
    captureState = "finishing";
    updateUI();

    // Flush whatever is left in each capture buffer.
    if (session) {
      try {
        for (const cap of session.captures) flushCapture(cap, true);
      } catch {}
    }

    await waitForQueue();

    // Stop replay recorder before tearing down the audio graph.
    let audioBlob = null;
    try {
      audioBlob = await stopReplayRecorder();
    } catch {
      audioBlob = null;
    }
    teardownAudioSession();

    const meetingId = currentMeeting.id;

    if (audioBlob) {
      try {
        const mime = (audioBlob.type || "audio/webm").split(";")[0].trim();
        await api(`/api/meetings/${meetingId}/audio`, {
          method: "POST",
          headers: { "content-type": mime || "audio/webm" },
          body: audioBlob,
        });
      } catch (err) {
        if (err.status !== 401) {
          console.error("Audio upload failed", err);
          showToast("Audio replay couldn't be saved, but your notes and transcript are safe.");
        }
      }
    }

    let result = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        result = await api(`/api/meetings/${meetingId}/finish`, {
          method: "POST",
          body: JSON.stringify({ durationMs: Math.round(elapsedMs) }),
        });
        break;
      } catch (err) {
        if (err.status === 401) return;
        if (attempt === 0) {
          await sleep(900);
        } else {
          console.error("Finish failed", err);
          showToast(err.message || "Couldn't save the meeting. Please try again.");
        }
      }
    }

    if (result) {
      currentMeeting = result.meeting;
      if (result.notes) {
        currentNotes = normalizeNotesClient(result.notes);
        renderNotes(currentNotes);
      }
      if (Array.isArray(result.segments)) {
        currentSegments = result.segments;
        refreshTranscriptFromSegments();
      }
      if (result.warning) showToast(result.warning, 6000);
      el.finishedBar.hidden = false;
      launchConfetti();
      showToast("Meeting saved — kept for 7 days.");
    }

    captureState = "done";
    stopTimer();
    el.meetingSubtitle.textContent = currentMeeting
      ? `${formatDate(currentMeeting.startedAt)} · saved`
      : formatDate(Math.floor(Date.now() / 1000));
    updateUI();
    fetchUsage();
  }

  async function cancelRecording() {
    if (captureState !== "recording" && captureState !== "paused") return;
    const ok = window.confirm("Cancel and discard this recording? Nothing will be saved.");
    if (!ok) return;

    const meetingId = currentMeeting?.id;
    const cancelledGeneration = session?.generation ?? sessionGeneration;
    // Invalidate this session immediately so late responses are ignored.
    sessionGeneration += 1;
    queue = [];
    try {
      activeChunkController?.abort();
    } catch {}
    activeChunkController = null;
    drainQueueWaiters();
    stopTimer();
    captureState = "idle";

    try {
      if (session?.recorder && session.recorder.state !== "inactive") session.recorder.stop();
    } catch {}
    teardownAudioSession();

    if (meetingId) {
      api(`/api/meetings/${meetingId}`, { method: "DELETE" }).catch((err) => {
        console.error("Failed to discard cancelled meeting", err);
      });
    }

    // Ignore any stale queued items from this generation.
    queue = queue.filter((item) => item.generation !== cancelledGeneration);

    currentMeeting = null;
    currentSegments = [];
    currentNotes = emptyNotes();
    elapsedMs = 0;
    clearRecorderDisplay();
    el.timer.textContent = "00:00";
    el.finishedBar.hidden = true;
    el.meetingTitle.disabled = false;
    el.meetingTitle.value = defaultTitle();
    el.meetingSubtitle.textContent = formatDate(Math.floor(Date.now() / 1000));
    updateUI();
    showToast("Recording cancelled — nothing was saved.");
  }

  function resetRecorderView() {
    if (captureState === "recording" || captureState === "paused" || captureState === "finishing") return;
    stopTimer();
    teardownAudioSession();
    clearRecorderDisplay();
    currentMeeting = null;
    currentSegments = [];
    currentNotes = emptyNotes();
    elapsedMs = 0;
    queue = [];
    queueBusy = false;
    el.timer.textContent = "00:00";
    el.finishedBar.hidden = true;
    el.meetingTitle.disabled = false;
    el.meetingTitle.value = defaultTitle();
    el.meetingSubtitle.textContent = formatDate(Math.floor(Date.now() / 1000));
    captureState = "idle";
    updateUI();
  }

  function clearRecorderDisplay() {
    el.transcriptBody.querySelectorAll(".t-line").forEach((n) => n.remove());
    el.transcriptEmpty.hidden = false;
    renderNotes(emptyNotes());
    el.finishedBar.hidden = true;
    el.timer.textContent = "00:00";
  }

  // ---------------- UI state ----------------
  function translationsEnabled() {
    return el.sourceLang.value !== el.targetLang.value;
  }

  function updateLangPair() {
    const src = el.sourceLang.value;
    const dst = el.targetLang.value;
    el.langPair.textContent =
      src === dst ? `${src.toUpperCase()} · Transcript only` : `${src.toUpperCase()} → ${dst.toUpperCase()}`;
  }

  function updateUI() {
    const isRec = captureState === "recording";
    const isPaused = captureState === "paused";
    const isFinishing = captureState === "finishing";
    const isDone = captureState === "done";
    const isBusyMedia = isRec || isPaused || isFinishing;

    el.recBtn.classList.toggle("is-live", isRec);
    el.recBtn.classList.toggle("is-paused", isPaused);
    el.recBtn.disabled = isFinishing;
    el.stopBtn.disabled = !(isRec || isPaused);
    el.cancelBtn.disabled = !(isRec || isPaused);

    el.statusPill.className =
      "status-pill" +
      (isRec ? " is-live" : isPaused ? " is-paused" : isDone ? " is-done" : "");
    el.statusPill.innerHTML =
      '<span class="pulse-dot"></span>' +
      (isRec ? "Live" : isPaused ? "Paused" : isFinishing ? "Saving" : isDone ? "Saved" : "Ready");

    el.liveBadge.className =
      "live-badge" + (isRec ? " is-live" : isPaused ? " is-paused" : isDone ? " is-done" : "");
    el.liveBadge.innerHTML =
      '<span class="live-dot"></span>' +
      (isRec ? "Recording" : isPaused ? "Paused" : isFinishing ? "Finishing" : isDone ? "Complete" : "Idle");

    el.consentLine.hidden = !(isRec || isPaused);
    el.consentLine.textContent = isPaused
      ? "Recording paused — everyone can relax for a moment"
      : "Recording in progress — make sure everyone knows";

    el.meetingTitle.disabled = isBusyMedia;
    el.sourceLang.disabled = isBusyMedia;
    el.targetLang.disabled = isBusyMedia;
    el.swapBtn.disabled = isBusyMedia;
    el.shareAudio.disabled = isBusyMedia;

    let aiClass = "ai-chip";
    let aiText = "Waiting";
    let mascotState = "idle";
    let tip = "Hi! I'm Giraffe. Press record and I'll start listening.";
    let recTitle = "Ready when you are";
    let recHint = "Click the mic to start a new meeting.";
    let recAria = "Start recording";

    if (isRec) {
      recAria = "Pause recording";
      if (queueBusy) {
        aiClass = "ai-chip is-working";
        aiText = "Rewriting notes…";
        mascotState = "transcribing";
        tip = "Ooh, let me write that down…";
        recTitle = "Giraffe is transcribing…";
        recHint = translationsEnabled()
          ? "Translating and rewriting your notes."
          : "Rewriting your notes as you talk.";
      } else {
        aiClass = "ai-chip" + (hasAnyNotes(currentNotes) ? " is-done" : "");
        aiText = hasAnyNotes(currentNotes) ? "Notes up to date ✓" : "Listening…";
        mascotState = "listening";
        tip = translationsEnabled()
          ? "I'm all ears! Listening and translating as you talk."
          : "I'm all ears! Listening and taking notes as you talk.";
        recTitle = "Giraffe is listening…";
        recHint = `Recording in ${CHUNK_SECONDS}s chunks for near-live notes.`;
      }
    } else if (isPaused) {
      recAria = "Resume recording";
      aiText = "Paused";
      mascotState = "paused";
      tip = "Paused — take your time.";
      recTitle = "Paused";
      recHint = "Tap the mic whenever you're ready to continue.";
    } else if (isFinishing) {
      aiClass = "ai-chip is-working";
      aiText = "Polishing notes…";
      mascotState = "thinking";
      tip = "Writing the final notes…";
      recTitle = "Finishing up…";
      recHint = "Transcribing the last bit and polishing your notes.";
      recAria = "Finishing";
    } else if (isDone) {
      aiClass = "ai-chip" + (hasAnyNotes(currentNotes) ? " is-done" : "");
      aiText = hasAnyNotes(currentNotes) ? "Notes ready ✓" : "Complete";
      mascotState = "done";
      tip = "All done! Your notes are ready to share.";
      recTitle = "Meeting complete";
      recHint = "Saved to History — available for 7 days.";
      recAria = "Start a new meeting";
    }

    el.aiChip.className = aiClass;
    el.aiChip.innerHTML = '<span class="sparkle">✦</span> ' + aiText;
    el.mascotMini.dataset.state = mascotState;
    el.tipText.textContent = tip;
    el.recTitle.textContent = recTitle;
    el.recHint.textContent = recHint;
    el.recBtn.setAttribute("aria-label", recAria);
    updateLangPair();
  }

  // ---------------- Notes rendering ----------------
  function normalizeNotesClient(input) {
    const notes = input && typeof input === "object" ? input : {};
    const clean = (v) => (typeof v === "string" ? v.trim() : "");
    return {
      summary: (Array.isArray(notes.summary) ? notes.summary : []).map(clean).filter(Boolean),
      decisions: (Array.isArray(notes.decisions) ? notes.decisions : []).map(clean).filter(Boolean),
      actions: (Array.isArray(notes.actions) ? notes.actions : [])
        .map((a) => {
          if (typeof a === "string") return { owner: "", text: a.trim(), due: "" };
          if (!a || typeof a !== "object") return null;
          const text = clean(a.text || a.task || a.action);
          if (!text) return null;
          return { owner: clean(a.owner), text, due: clean(a.due) };
        })
        .filter(Boolean),
    };
  }

  function hasAnyNotes(notes) {
    return !!(notes && (notes.summary?.length || notes.decisions?.length || notes.actions?.length));
  }

  function renderNotes(notes) {
    const n = normalizeNotesClient(notes);
    el.summaryList.innerHTML = "";
    el.decisionsList.innerHTML = "";
    el.actionsList.innerHTML = "";

    const hasAny = hasAnyNotes(n);
    el.notesEmpty.hidden = hasAny;
    document.querySelectorAll(".note-group").forEach((group) => {
      const type = group.dataset.group;
      const key = type === "summary" ? "summary" : type === "decisions" ? "decisions" : "actions";
      group.hidden = !(n[key]?.length > 0);
    });

    for (const item of n.summary) {
      const li = document.createElement("li");
      li.textContent = item;
      el.summaryList.appendChild(li);
    }
    for (const item of n.decisions) {
      const li = document.createElement("li");
      li.textContent = item;
      el.decisionsList.appendChild(li);
    }
    for (const item of n.actions) {
      const li = document.createElement("li");
      if (item.owner) {
        const owner = document.createElement("span");
        owner.className = "owner";
        owner.textContent = item.owner;
        li.appendChild(owner);
      }
      li.appendChild(document.createTextNode(item.text + (item.due ? " · " + item.due : "")));
      el.actionsList.appendChild(li);
    }
    if (el.notesBody) el.notesBody.scrollTop = el.notesBody.scrollHeight;
  }

  function renderNotesInto(container, notes) {
    const n = normalizeNotesClient(notes);
    container.innerHTML = "";
    if (!hasAnyNotes(n)) {
      const p = document.createElement("p");
      p.className = "muted-line";
      p.textContent = "No notes were generated for this meeting.";
      container.appendChild(p);
      return;
    }
    const sections = [
      ["Summary", n.summary, false],
      ["Decisions", n.decisions, false],
      ["Action items", n.actions, true],
    ];
    for (const [title, items, isActions] of sections) {
      if (!items.length) continue;
      const group = document.createElement("div");
      group.className = "note-group detail-note-group";
      const h5 = document.createElement("h5");
      h5.textContent = title;
      group.appendChild(h5);
      const ul = document.createElement("ul");
      if (isActions) ul.className = "actions-list";
      for (const item of items) {
        const li = document.createElement("li");
        if (isActions) {
          if (item.owner) {
            const owner = document.createElement("span");
            owner.className = "owner";
            owner.textContent = item.owner;
            li.appendChild(owner);
          }
          li.appendChild(document.createTextNode(item.text + (item.due ? " · " + item.due : "")));
        } else {
          li.textContent = item;
        }
        ul.appendChild(li);
      }
      group.appendChild(ul);
      container.appendChild(group);
    }
  }

  // ---------------- Transcript rendering ----------------
  function buildLineElement(segment) {
    const meta = SPEAKER_META[segment.speaker] || SPEAKER_META.speaker;
    const line = document.createElement("div");
    line.className = "t-line";

    const avatar = document.createElement("div");
    avatar.className = "t-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.style.background = meta.color;
    avatar.textContent = meta.initials;

    const main = document.createElement("div");
    main.className = "t-main";

    const metaRow = document.createElement("div");
    metaRow.className = "t-meta";
    const name = document.createElement("span");
    name.className = "t-name";
    name.textContent = meta.label;
    const role = document.createElement("span");
    role.className = "t-role";
    role.textContent = meta.role;
    const time = document.createElement("span");
    time.className = "t-time";
    time.textContent = formatClock(segment.startMs || 0);
    metaRow.append(name, role, time);

    const text = document.createElement("p");
    text.className = "t-text";
    text.textContent = escapeText(segment.text);

    main.append(metaRow, text);

    if (segment.translation) {
      const tr = document.createElement("div");
      tr.className = "t-translation";
      tr.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1 15.93A8 8 0 0 1 4 10c0-.62.07-1.22.2-1.8L9 13.2v1a2 2 0 0 0 2 2v1.73Zm5.9-2.19A2 2 0 0 0 15 14h-1v-3a1 1 0 0 0-1-1H8v-2h2a1 1 0 0 0 1-1V6h2a2 2 0 0 1 2 2v1h1a2 2 0 0 1 2 2v3.74Z"/></svg>';
      const span = document.createElement("span");
      span.textContent = segment.translation;
      tr.appendChild(span);
      main.appendChild(tr);
    }

    line.append(avatar, main);
    return line;
  }

  function appendTranscriptSegment(segment, isLive) {
    el.transcriptEmpty.hidden = true;
    const line = buildLineElement(segment);
    if (isLive) line.classList.add("is-current");
    el.transcriptBody.querySelectorAll(".t-line.is-current").forEach((n) => n.classList.remove("is-current"));
    el.transcriptBody.appendChild(line);
    el.transcriptBody.scrollTop = el.transcriptBody.scrollHeight;
  }

  function refreshTranscriptFromSegments() {
    el.transcriptBody.querySelectorAll(".t-line").forEach((n) => n.remove());
    if (!currentSegments.length) {
      el.transcriptEmpty.hidden = false;
      return;
    }
    el.transcriptEmpty.hidden = true;
    for (const seg of currentSegments) {
      el.transcriptBody.appendChild(buildLineElement(seg));
    }
    el.transcriptBody.scrollTop = el.transcriptBody.scrollHeight;
  }

  // ---------------- Waveform canvas ----------------
  const waveCtx = el.wave.getContext("2d");
  const BAR_COUNT = 48;
  let waveW = 0;
  let waveH = 0;
  let barHeights = new Array(BAR_COUNT).fill(4);

  function resizeWave() {
    const rect = el.wave.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    waveW = rect.width;
    waveH = rect.height;
    el.wave.width = Math.round(waveW * dpr);
    el.wave.height = Math.round(waveH * dpr);
    waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawWave(now) {
    requestAnimationFrame(drawWave);
    if (!waveW || !waveH) return;
    waveCtx.clearRect(0, 0, waveW, waveH);

    const isRec = captureState === "recording";
    const isPaused = captureState === "paused";
    const isFinishing = captureState === "finishing";
    const perf = now / 1000;
    const t = elapsedMs / 1000;

    const levelTarget = isRec ? Math.min(1, micLevel * 12) : 0;
    smoothLevel += (levelTarget - smoothLevel) * 0.18;

    const gap = 3.5;
    const barW = (waveW - gap * (BAR_COUNT - 1)) / BAR_COUNT;
    const maxH = waveH * 0.92;

    const grad = waveCtx.createLinearGradient(0, 0, waveW, 0);
    if (isPaused || (captureState === "done" && !isRec)) {
      grad.addColorStop(0, "#E4C99F");
      grad.addColorStop(1, "#E9B97C");
    } else {
      grad.addColorStop(0, "#F6A723");
      grad.addColorStop(0.5, "#F08A3E");
      grad.addColorStop(1, "#EF6E4C");
    }
    waveCtx.fillStyle = grad;

    for (let i = 0; i < BAR_COUNT; i++) {
      let target;
      if (isRec) {
        const amp = Math.max(0.1, smoothLevel);
        const wave =
          Math.abs(Math.sin(t * 5.2 + i * 0.55)) * 0.55 +
          Math.abs(Math.sin(t * 2.7 + i * 1.17)) * 0.3 +
          Math.abs(Math.sin(t * 9.1 + i * 0.29)) * 0.15;
        target = Math.max(4, maxH * wave * amp * 1.25);
      } else if (isFinishing) {
        const wave = Math.abs(Math.sin(perf * 4 + i * 0.5)) * 0.5 + 0.5;
        target = Math.max(4, maxH * 0.2 * wave);
      } else if (isPaused) {
        target = 4;
      } else {
        const wave = Math.abs(Math.sin(perf * 1.5 + i * 0.45)) * 0.5 + 0.5;
        target = Math.max(4, maxH * 0.16 * wave * 0.6);
      }
      barHeights[i] += (target - barHeights[i]) * (isRec ? 0.32 : 0.12);
      const h = Math.max(4, Math.min(maxH, barHeights[i]));
      const x = i * (barW + gap);
      const y = (waveH - h) / 2;
      waveCtx.beginPath();
      if (waveCtx.roundRect) {
        waveCtx.roundRect(x, y, Math.max(2, barW), h, Math.min(barW / 2, 4));
      } else {
        waveCtx.rect(x, y, Math.max(2, barW), h);
      }
      waveCtx.fill();
    }
  }

  // ---------------- Usage ----------------
  async function fetchUsage() {
    try {
      const data = await api("/api/usage");
      const usage = data.usage;
      if (!usage) return;
      const aiPct = Math.max(0, Math.min(100, usage.neurons.percent));
      const storagePct = Math.max(0, Math.min(100, Math.max(usage.r2.percent, usage.d1.percent)));

      el.usageAiText.textContent = `${usage.neurons.percent}%`;
      el.usageAiBar.style.width = `${aiPct}%`;
      el.usageAiBar.classList.toggle("is-warn", usage.neurons.percent >= 80);
      el.usageAiBar.parentElement.title = `Estimated ${usage.neurons.used} of ${usage.neurons.limit} free daily neurons used.`;

      el.usageStorageText.textContent = `${Math.max(usage.r2.percent, usage.d1.percent)}%`;
      el.usageStorageBar.style.width = `${storagePct}%`;
      el.usageStorageBar.classList.toggle("is-warn", Math.max(usage.r2.percent, usage.d1.percent) >= 80);
      el.usageStorageBar.parentElement.title = `Audio: ${usage.r2.percent}% of ${usage.r2.limitLabel}. Database: ${usage.d1.percent}% of ${usage.d1.limitLabel}.`;
    } catch {
      // Silent — usage card is informational only.
    }
  }

  // ---------------- Views ----------------
  let historyLoaded = false;

  async function switchView(name) {
    if (name !== "recorder" && (captureState === "recording" || captureState === "paused" || captureState === "finishing")) {
      showToast("End the meeting before leaving the recorder.");
      return;
    }
    document.querySelectorAll(".side-item").forEach((item) => {
      item.classList.toggle("is-active", item.dataset.view === name);
    });
    el.viewRecorder.hidden = name !== "recorder";
    el.viewHistory.hidden = name !== "history";
    el.viewInvites.hidden = name !== "invites";
    if (name === "history") await loadHistory();
    if (name === "invites") await loadInvites();
  }

  // ---------------- History ----------------
  async function loadHistory() {
    try {
      const data = await api("/api/meetings");
      historyData = data.meetings || [];
      historyLoaded = true;
      renderHistoryList();
    } catch (err) {
      if (err.status !== 401) {
        el.historyList.innerHTML = '<p class="history-empty">Could not load history. Try again.</p>';
      }
    }
  }

  function renderHistoryList() {
    el.historyList.innerHTML = "";
    if (!historyData.length) {
      const p = document.createElement("p");
      p.className = "history-empty";
      p.textContent = "No saved meetings yet. Record one in the Recorder and it will show up here.";
      el.historyList.appendChild(p);
      return;
    }
    for (const meeting of historyData) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-item" + (meeting.id === selectedMeetingId ? " is-selected" : "");
      btn.dataset.id = meeting.id;

      const top = document.createElement("div");
      top.className = "history-item-top";
      const title = document.createElement("strong");
      title.textContent = meeting.title;
      top.appendChild(title);
      const badge = document.createElement("span");
      badge.className = "history-badge" + (meeting.status === "completed" ? "" : " is-recording");
      badge.textContent = meeting.status === "completed" ? "Saved" : "Incomplete";
      top.appendChild(badge);

      const meta = document.createElement("div");
      meta.className = "history-item-meta";
      const parts = [formatDate(meeting.startedAt)];
      if (meeting.status === "completed") {
        parts.push(formatDuration(meeting.durationMs));
        parts.push(expiryLabel(meeting.expiresAt));
      }
      meta.textContent = parts.filter(Boolean).join(" · ");
      const meta2 = document.createElement("div");
      meta2.className = "history-item-meta";
      meta2.textContent = `${meeting.segmentCount || 0} transcript line${meeting.segmentCount === 1 ? "" : "s"}${meeting.share ? " · shared" : ""}`;

      btn.append(top, meta, meta2);
      btn.addEventListener("click", () => openMeeting(meeting.id));
      el.historyList.appendChild(btn);
    }
  }

  async function openMeeting(id) {
    selectedMeetingId = id;
    renderHistoryList();
    try {
      const data = await api(`/api/meetings/${id}`);
      selectedMeetingPayload = data;
      renderMeetingDetail(data);
    } catch (err) {
      if (err.status !== 401) {
        el.detailEmpty.hidden = false;
        el.meetingDetail.hidden = true;
        showToast(err.message || "Could not open that meeting.");
      }
    }
  }

  function renderMeetingDetail(data) {
    const { meeting, notes, segments } = data;
    el.detailEmpty.hidden = true;
    el.meetingDetail.hidden = false;

    const shareUrl = meeting.share ? location.origin + meeting.share.url : "";
    const metaParts = [
      formatDate(meeting.startedAt),
      formatDuration(meeting.durationMs),
      expiryLabel(meeting.expiresAt),
    ].filter(Boolean);

    el.meetingDetail.innerHTML = `
      <div class="detail-head">
        <div>
          <span class="card-label">Saved meeting</span>
          <h3 class="detail-title"></h3>
          <p class="detail-meta"></p>
        </div>
        <button class="btn btn-small btn-ghost danger-btn" type="button" id="deleteMeetingBtn">Delete</button>
      </div>
      <div class="detail-audio" id="detailAudio"></div>
      <div class="detail-exports" id="detailExports">
        <span class="export-title">📤 Export &amp; share</span>
        <div class="export-buttons">
          <button class="export-chip" type="button" id="exportMinutesBtn">📄 Minutes .txt</button>
          <button class="export-chip" type="button" id="exportTranscriptBtn">💬 Transcript .txt</button>
          <button class="export-chip" type="button" id="exportPdfBtn">📕 Download PDF</button>
          <button class="export-chip" type="button" id="printPdfBtn">🖨️ Print / Save PDF</button>
          <button class="export-chip" type="button" id="sharePdfBtn">📤 Share PDF</button>
          <button class="export-chip chip-whatsapp" type="button" id="whatsAppBtn">🟢 WhatsApp</button>
          <button class="export-chip" type="button" id="shareAllBtn">📲 Share…</button>
          ${
            meeting.hasAudio
              ? '<button class="export-chip" type="button" id="downloadAudioBtn">🎙️ Download audio</button><button class="export-chip" type="button" id="shareAudioBtn">🎙️ Share audio</button>'
              : ""
          }
        </div>
        <p class="export-note">Share PDF / audio opens your phone's share sheet when supported (pick WhatsApp); otherwise the file downloads so you can attach it. Audio is available for 7 days.</p>
      </div>
      <div class="detail-share" id="detailShare"></div>
      <div class="detail-section">
        <h4>Notes</h4>
        <div class="detail-notes" id="detailNotes"></div>
      </div>
      <div class="detail-section">
        <h4>Transcript</h4>
        <div class="detail-transcript" id="detailTranscript"></div>
      </div>
    `;
    el.meetingDetail.querySelector(".detail-title").textContent = meeting.title;
    el.meetingDetail.querySelector(".detail-meta").textContent = metaParts.join(" · ");

    // Audio player
    const audioWrap = el.meetingDetail.querySelector("#detailAudio");
    if (meeting.hasAudio) {
      audioWrap.innerHTML = '<audio class="audio-player" controls preload="metadata"></audio>';
      const audio = audioWrap.querySelector("audio");
      audio.src = meeting.audioUrl;
      audio.addEventListener("error", () => {
        const p = document.createElement("p");
        p.className = "muted-line";
        p.textContent = "Audio replay couldn't be loaded.";
        audioWrap.innerHTML = "";
        audioWrap.appendChild(p);
      });
    } else {
      const p = document.createElement("p");
      p.className = "muted-line";
      p.textContent = "No audio replay saved for this meeting.";
      audioWrap.appendChild(p);
    }

    // Share controls
    const shareWrap = el.meetingDetail.querySelector("#detailShare");
    if (meeting.share) {
      shareWrap.innerHTML = `
        <label class="share-label" for="shareLinkInput">Read-only share link</label>
        <div class="share-row">
          <input class="share-input" id="shareLinkInput" readonly />
          <button class="btn btn-small btn-primary" type="button" id="copyShareBtn">Copy</button>
          <button class="btn btn-small btn-ghost" type="button" id="revokeShareBtn">Revoke</button>
        </div>
        <p class="share-note">Anyone with this link can read the notes, transcript and translations. No audio. The link stops working when the meeting is deleted.</p>
      `;
      const input = shareWrap.querySelector("#shareLinkInput");
      input.value = shareUrl;
      input.addEventListener("focus", () => input.select());
      shareWrap.querySelector("#copyShareBtn").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(shareUrl);
          showToast("Share link copied.");
        } catch {
          input.select();
          document.execCommand?.("copy");
          showToast("Share link selected — copy it manually.");
        }
      });
      shareWrap.querySelector("#revokeShareBtn").addEventListener("click", async () => {
        try {
          await api(`/api/meetings/${meeting.id}/share`, { method: "DELETE" });
          meeting.share = null;
          renderMeetingDetail(data);
          loadHistory();
          showToast("Share link revoked.");
        } catch (err) {
          showToast(err.message || "Could not revoke the link.");
        }
      });
    } else {
      shareWrap.innerHTML = `
        <div class="share-empty">
          <div>
            <strong>Share this meeting</strong>
            <p class="share-note">Create a read-only link for someone else — no account needed. Notes and transcript only, no audio.</p>
          </div>
          <button class="btn btn-small btn-primary" type="button" id="createShareBtn">Create share link</button>
        </div>
      `;
      shareWrap.querySelector("#createShareBtn").addEventListener("click", async () => {
        try {
          const res = await api(`/api/meetings/${meeting.id}/share`, { method: "POST" });
          meeting.share = res.share;
          renderMeetingDetail(data);
          loadHistory();
          showToast("Share link ready.");
        } catch (err) {
          showToast(err.message || "Could not create the share link.");
        }
      });
    }

    // Export & share controls
    wireExportControls(el.meetingDetail, data);

    // Delete
    el.meetingDetail.querySelector("#deleteMeetingBtn").addEventListener("click", async () => {
      const ok = window.confirm(`Delete "${meeting.title}"? This removes the notes, transcript, audio and share link.`);
      if (!ok) return;
      try {
        await api(`/api/meetings/${meeting.id}`, { method: "DELETE" });
        selectedMeetingId = null;
        selectedMeetingPayload = null;
        el.meetingDetail.hidden = true;
        el.detailEmpty.hidden = false;
        await loadHistory();
        fetchUsage();
        showToast("Meeting deleted.");
      } catch (err) {
        showToast(err.message || "Could not delete the meeting.");
      }
    });

    // Notes + transcript
    renderNotesInto(el.meetingDetail.querySelector("#detailNotes"), notes);
    const transcriptWrap = el.meetingDetail.querySelector("#detailTranscript");
    transcriptWrap.innerHTML = "";
    if (!segments.length) {
      const p = document.createElement("p");
      p.className = "muted-line";
      p.textContent = "No transcript was captured for this meeting.";
      transcriptWrap.appendChild(p);
    } else {
      for (const seg of segments) transcriptWrap.appendChild(buildLineElement(seg));
    }
  }

  // ---------------- Export & share ----------------
  const X = () => window.GiraffeExport;

  function audioExtFor(mime) {
    const m = String(mime || "").toLowerCase();
    if (m.includes("mp4") || m.includes("m4a")) return "m4a";
    if (m.includes("ogg")) return "ogg";
    if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
    if (m.includes("wav")) return "wav";
    return "webm";
  }

  async function fetchMeetingAudioBlob(meeting) {
    const url = meeting.audioUrl || `/api/meetings/${meeting.id}/audio`;
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error("Could not load the recording.");
    const blob = await res.blob();
    if (!blob.size) throw new Error("The recording is empty.");
    return { blob, ext: audioExtFor(blob.type || "audio/webm") };
  }

  async function ensureShareUrlForMeeting(meeting, data) {
    if (meeting.share?.url) return location.origin + meeting.share.url;
    const res = await api(`/api/meetings/${meeting.id}/share`, { method: "POST" });
    meeting.share = res.share;
    if (data) renderMeetingDetail(data);
    return location.origin + res.share.url;
  }

  async function shareOnWhatsApp(meeting, data) {
    try {
      const url = await ensureShareUrlForMeeting(meeting, data);
      const message = `📝 ${meeting.title} — shared notes from Giraffe\n${url}`;
      const wa = X().whatsAppUrl(message);
      const win = window.open(wa, "_blank", "noopener");
      if (!win) location.href = wa;
    } catch (err) {
      showToast(err.message || "Could not open WhatsApp.");
    }
  }

  async function downloadMeetingAudio(data) {
    try {
      showToast("Preparing audio…", 1200);
      const { blob, ext } = await fetchMeetingAudioBlob(data.meeting);
      const filename = X().safeFilename(data.meeting.title, "meeting-audio", ext);
      X().downloadBlob(blob, filename);
      showToast("Audio downloaded.");
    } catch (err) {
      showToast(err.message || "Could not download the audio.");
    }
  }

  async function shareMeetingAudio(data) {
    const { meeting } = data;
    try {
      showToast("Preparing audio to share…", 1400);
      const { blob, ext } = await fetchMeetingAudioBlob(meeting);
      const filename = X().safeFilename(meeting.title, "meeting-audio", ext);
      const file = new File([blob], filename, { type: blob.type || "audio/webm" });
      if (X().canShareFile(file)) {
        try {
          await navigator.share({
            files: [file],
            title: meeting.title,
            text: `🎙️ Recording — ${meeting.title}`,
          });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
      }
      X().downloadBlob(blob, filename);
      showToast("Audio downloaded — attach it in WhatsApp.");
    } catch (err) {
      showToast(err.message || "Could not share the audio.");
    }
  }

  async function shareMeetingPdf(data) {
    try {
      showToast("Preparing PDF…", 1200);
      const result = await X().sharePdf(data);
      if (result && result.downloaded) showToast("PDF downloaded — attach it in WhatsApp.");
    } catch (err) {
      showToast(err.message || "Could not share the PDF.");
    }
  }

  async function shareAllMeetingFiles(data) {
    const { meeting } = data;
    try {
      const files = [
        new File(
          [new Blob([X().minutesText(data)], { type: "text/plain;charset=utf-8" })],
          X().safeFilename(meeting.title, "minutes", "txt"),
          { type: "text/plain" }
        ),
        new File(
          [new Blob([X().transcriptText(data)], { type: "text/plain;charset=utf-8" })],
          X().safeFilename(meeting.title, "transcript", "txt"),
          { type: "text/plain" }
        ),
        new File([X().pdfBlob(data)], X().pdfFilename(data), { type: "application/pdf" }),
      ];
      if (meeting.hasAudio) {
        try {
          const { blob, ext } = await fetchMeetingAudioBlob(meeting);
          files.push(
            new File([blob], X().safeFilename(meeting.title, "meeting-audio", ext), {
              type: blob.type || "audio/webm",
            })
          );
        } catch {}
      }
      if (navigator.canShare && navigator.share) {
        let canShareFiles = false;
        try {
          canShareFiles = navigator.canShare({ files });
        } catch {}
        if (canShareFiles) {
          try {
            await navigator.share({
              files,
              title: meeting.title,
              text: `Giraffe notes — ${meeting.title}`,
            });
            return;
          } catch (err) {
            if (err && err.name === "AbortError") return;
          }
        }
      }
      X().downloadMinutes(data);
      X().downloadTranscript(data);
      X().downloadPdf(data);
      showToast("Files downloaded — attach them in WhatsApp.");
    } catch (err) {
      showToast(err.message || "Could not share the files.");
    }
  }

  function wireExportControls(root, data) {
    const { meeting } = data;
    const on = (id, handler) => {
      const btn = root.querySelector(`#${id}`);
      if (btn) btn.addEventListener("click", handler);
    };
    on("exportMinutesBtn", () => {
      X().downloadMinutes(data);
      showToast("Minutes downloaded as text.");
    });
    on("exportTranscriptBtn", () => {
      X().downloadTranscript(data);
      showToast("Transcript downloaded as text.");
    });
    on("exportPdfBtn", () => {
      X().downloadPdf(data);
      showToast("PDF downloaded.");
    });
    on("printPdfBtn", () => {
      if (X().openPrint(data)) showToast('Print view opened — choose "Save as PDF" on phones.');
      else showToast("Allow pop-ups so Giraffe can open the print view.");
    });
    on("sharePdfBtn", () => shareMeetingPdf(data));
    on("whatsAppBtn", () => shareOnWhatsApp(meeting, data));
    on("shareAllBtn", () => shareAllMeetingFiles(data));
    on("downloadAudioBtn", () => downloadMeetingAudio(data));
    on("shareAudioBtn", () => shareMeetingAudio(data));
  }

  // ---------------- Invites ----------------
  async function loadInvites() {
    try {
      const data = await api("/api/admin/invites");
      renderInvites(data.invites || []);
    } catch (err) {
      if (err.status !== 401) {
        el.inviteList.innerHTML = '<p class="history-empty">Could not load invites.</p>';
      }
    }
  }

  function renderInvites(invites) {
    el.inviteList.innerHTML = "";
    if (!invites.length) {
      const p = document.createElement("p");
      p.className = "history-empty";
      p.textContent = "No invite codes yet. Generate one for the next person you want to add.";
      el.inviteList.appendChild(p);
      return;
    }
    for (const invite of invites) {
      const row = document.createElement("div");
      row.className = "invite-row";
      const code = document.createElement("code");
      code.className = "invite-code";
      code.textContent = invite.code;

      const info = document.createElement("div");
      info.className = "invite-info";
      let status = "Unused";
      if (invite.used_by_email) status = `Used by ${invite.used_by_name || invite.used_by_email}`;
      else if (invite.revoked) status = "Revoked";
      info.textContent = `${status} · created ${formatDate(invite.created_at)}`;

      row.append(code, info);

      if (!invite.used_by_email && !invite.revoked) {
        const actions = document.createElement("div");
        actions.className = "invite-actions";
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "btn btn-small btn-ghost";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(invite.code);
            showToast("Invite code copied.");
          } catch {
            showToast("Copy failed — select the code manually.");
          }
        });
        const revokeBtn = document.createElement("button");
        revokeBtn.type = "button";
        revokeBtn.className = "btn btn-small btn-ghost danger-btn";
        revokeBtn.textContent = "Revoke";
        revokeBtn.addEventListener("click", async () => {
          try {
            await api(`/api/admin/invites/${encodeURIComponent(invite.code)}/revoke`, { method: "POST" });
            await loadInvites();
            showToast("Invite revoked.");
          } catch (err) {
            showToast(err.message || "Could not revoke invite.");
          }
        });
        actions.append(copyBtn, revokeBtn);
        row.appendChild(actions);
      }
      el.inviteList.appendChild(row);
    }
  }

  // ---------------- Event wiring ----------------
  el.recBtn.addEventListener("click", () => {
    if (captureState === "idle" || captureState === "done") startRecording();
    else if (captureState === "recording") pauseRecording();
    else if (captureState === "paused") resumeRecording();
  });

  el.stopBtn.addEventListener("click", endMeeting);
  el.cancelBtn.addEventListener("click", cancelRecording);

  el.newMeetingBtn.addEventListener("click", resetRecorderView);
  el.newMeetingFromHistory.addEventListener("click", () => {
    resetRecorderView();
    switchView("recorder");
    el.meetingTitle.focus();
  });

  el.openHistoryBtn.addEventListener("click", async () => {
    const id = currentMeeting?.id;
    await switchView("history");
    if (id) openMeeting(id);
  });

  el.sourceLang.addEventListener("change", () => {
    updateLangPair();
  });
  el.targetLang.addEventListener("change", () => {
    updateLangPair();
  });
  el.swapBtn.addEventListener("click", () => {
    if (captureState === "recording" || captureState === "paused" || captureState === "finishing") return;
    const src = el.sourceLang.value;
    el.sourceLang.value = el.targetLang.value;
    el.targetLang.value = src;
    updateLangPair();
  });

  document.querySelectorAll(".side-item").forEach((item) => {
    item.addEventListener("click", () => switchView(item.dataset.view));
  });

  el.logoutBtn.addEventListener("click", async () => {
    if (captureState === "recording" || captureState === "paused" || captureState === "finishing") {
      showToast("End the meeting before signing out.");
      return;
    }
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {}
    location.href = "/";
  });

  el.createInviteBtn.addEventListener("click", async () => {
    el.createInviteBtn.disabled = true;
    try {
      const res = await api("/api/admin/invites", { method: "POST" });
      await loadInvites();
      showToast(`New invite code: ${res.invite.code}`, 5000);
    } catch (err) {
      showToast(err.message || "Could not create an invite code.");
    } finally {
      el.createInviteBtn.disabled = false;
    }
  });

  window.addEventListener("beforeunload", (event) => {
    if (captureState === "recording" || captureState === "paused") {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  // ---------------- Confetti celebration ----------------
  function launchConfetti() {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const colors = ["#FFC93C", "#FF7A45", "#1FA89A", "#8B7BF0", "#FFD65E", "#4CC9F0", "#E4572E"];
    const layer = document.createElement("div");
    layer.className = "confetti-layer";
    layer.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 70; i++) {
      const piece = document.createElement("span");
      piece.className = "confetti-piece";
      piece.style.setProperty("--x", `${Math.random() * 100}%`);
      piece.style.setProperty("--delay", `${Math.random() * 0.5}s`);
      piece.style.setProperty("--drift", `${(Math.random() - 0.5) * 220}px`);
      piece.style.setProperty("--spin", `${360 + Math.random() * 720}deg`);
      piece.style.setProperty("--color", colors[i % colors.length]);
      piece.style.width = `${7 + Math.random() * 8}px`;
      piece.style.height = `${9 + Math.random() * 10}px`;
      if (i % 4 === 0) piece.style.borderRadius = "50%";
      layer.appendChild(piece);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 3400);
  }

  // ---------------- Boot ----------------
  async function boot() {
    try {
      const data = await api("/api/auth/me");
      if (!data.user) {
        location.href = "/login.html";
        return;
      }
      currentUser = data.user;
    } catch {
      return;
    }

    el.userName.textContent = currentUser.name;
    el.userEmail.textContent = currentUser.email;
    el.userAvatar.textContent = (currentUser.name || currentUser.email || "G").trim().charAt(0).toUpperCase();
    if (currentUser.isAdmin) {
      el.navInvites.hidden = false;
    } else {
      el.navInvites.remove();
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      el.shareAudio.disabled = true;
      el.captureOptionHint.textContent = "Computer audio sharing isn't available in this browser — microphone only.";
    }

    el.meetingTitle.value = defaultTitle();
    el.meetingSubtitle.textContent = formatDate(Math.floor(Date.now() / 1000));
    resizeWave();
    if ("ResizeObserver" in window) {
      new ResizeObserver(resizeWave).observe(el.wave);
    } else {
      window.addEventListener("resize", resizeWave);
    }
    requestAnimationFrame(drawWave);

    renderNotes(emptyNotes());
    updateUI();
    fetchUsage();
    setInterval(fetchUsage, 60000);
  }

  boot();
})();
