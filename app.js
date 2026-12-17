/* ============================================================
   Giraffe — front-end demo logic (no backend, simulated meeting)
   ============================================================ */

(function () {
  "use strict";

  // ---------- Demo meeting script ----------
  const SPEAKERS = {
    maya: { name: "Maya Chen", role: "Product Lead", initials: "M", color: "linear-gradient(135deg,#EF6E4C,#F58D4B)" },
    daniel: { name: "Daniel Okafor", role: "Design", initials: "D", color: "linear-gradient(135deg,#2E8F7B,#46B39C)" },
    priya: { name: "Priya Nair", role: "Engineering", initials: "P", color: "linear-gradient(135deg,#7D6AD6,#A08EF0)" }
  };

  const LINES = [
    {
      speaker: "maya", startAt: 0.6,
      text: "Morning everyone! Quick sync on the launch. The beta signup page went live last night and we're already at 1,200 signups.",
      tr: {
        af: "Goeiemôre almal! Vinnige sinchronisering oor die bekendstelling. Die beta-aanmeldblad het gisteraand regstreeks gegaan en ons is reeds op 1 200 aanmeldings.",
        es: "¡Buenos días a todos! Repaso rápido del lanzamiento. La página de registro beta se publicó anoche y ya tenemos 1.200 registros.",
        fr: "Bonjour à tous ! Petit point sur le lancement. La page d'inscription bêta est en ligne depuis hier soir et nous avons déjà 1 200 inscriptions."
      },
      tip: "Ooh, 1,200 signups! I've noted that down.",
      notes: [{ type: "summary", text: "Beta signup page launched; 1,200 signups overnight." }]
    },
    {
      speaker: "daniel", startAt: 4.4,
      text: "That's brilliant. The onboarding illustration still needs a final pass — I'll have the refreshed version in Figma by Thursday.",
      tr: {
        af: "Dis wonderlik. Die onboarding-illustrasie kort nog 'n laaste deurgang — ek sal die vernuwing teen Donderdag in Figma hê.",
        es: "Eso es genial. La ilustración de incorporación aún necesita un último repaso; tendré la versión renovada en Figma para el jueves.",
        fr: "C'est génial. L'illustration d'accueil a encore besoin d'une dernière retouche — j'aurai la version actualisée dans Figma d'ici jeudi."
      },
      tip: "Action item spotted for Daniel ✓",
      notes: [{ type: "action", owner: "Daniel", text: "Finish the refreshed onboarding illustration in Figma", due: "Thu" }]
    },
    {
      speaker: "priya", startAt: 8.2,
      text: "Backend recording pipeline is stable. We can ship live transcription to the beta group on Monday.",
      tr: {
        af: "Die backend-opnameruipel is stabiel. Ons kan Maandag regstreekse transkripsie na die betagroep stuur.",
        es: "El flujo de grabación del backend es estable. Podemos lanzar la transcripción en vivo al grupo beta el lunes.",
        fr: "Le pipeline d'enregistrement backend est stable. Nous pouvons livrer la transcription en direct au groupe bêta lundi."
      },
      tip: "Decision logged: live transcription ships Monday.",
      notes: [{ type: "decision", text: "Live transcription ships to the beta group on Monday." }]
    },
    {
      speaker: "maya", startAt: 12.0,
      text: "Perfect. Let's make sure the privacy page clearly explains that recordings stay in the EU.",
      tr: {
        af: "Perfek. Kom ons maak seker die privaatheidsblad verduidelik duidelik dat opnames in die EU bly.",
        es: "Perfecto. Asegurémonos de que la página de privacidad explique claramente que las grabaciones permanecen en la UE.",
        fr: "Parfait. Assurons-nous que la page de confidentialité explique clairement que les enregistrements restent dans l'UE."
      },
      tip: "Privacy note added — recordings stay in the EU.",
      notes: [{ type: "action", owner: "Maya", text: "Update the privacy page with the EU data-residency note", due: "This week" }]
    },
    {
      speaker: "daniel", startAt: 15.8,
      text: "I'll add a short explainer animation to the onboarding email too.",
      tr: {
        af: "Ek sal ook 'n kort verduidelikingsanimasie by die onboarding-e-pos voeg.",
        es: "También añadiré una breve animación explicativa al correo de incorporación.",
        fr: "J'ajouterai aussi une courte animation explicative à l'e-mail d'accueil."
      },
      tip: "Daniel's on animation duty too!",
      notes: [{ type: "action", owner: "Daniel", text: "Add a short explainer animation to the onboarding email", due: "Next week" }]
    },
    {
      speaker: "priya", startAt: 19.6,
      text: "We also need a fallback message when the microphone permission is denied.",
      tr: {
        af: "On het ook 'n terugvalboodskap nodig wanneer mikrofoontoestemming geweier word.",
        es: "También necesitamos un mensaje alternativo cuando se deniega el permiso del micrófono.",
        fr: "Il nous faut aussi un message de secours lorsque l'autorisation du microphone est refusée."
      },
      tip: "Good catch, Priya. Added to action items.",
      notes: [{ type: "action", owner: "Priya", text: "Add a fallback message for denied microphone permission", due: "Before beta" }]
    },
    {
      speaker: "maya", startAt: 23.4,
      text: "Agreed. Let's keep the launch date on the 14th and review progress again Friday.",
      tr: {
        af: "Akkoord. Kom ons hou die bekendstellingsdatum op die 14de en hersien vordering weer Vrydag.",
        es: "De acuerdo. Mantengamos la fecha de lanzamiento el día 14 y revisemos el progreso el viernes.",
        fr: "D'accord. Gardons la date de lancement au 14 et faisons un point vendredi."
      },
      tip: "Launch date locked: the 14th!",
      notes: [{ type: "decision", text: "Launch date stays on the 14th; progress review on Friday." }]
    },
    {
      speaker: "daniel", startAt: 27.2,
      text: "Sounds good. I'll send the calendar invite for the Friday review.",
      tr: {
        af: "Klink goed. Ek sal die kalenderuitnodiging vir die Vrydag-hersiening stuur.",
        es: "Suena bien. Enviaré la invitación de calendario para la revisión del viernes.",
        fr: "Très bien. J'enverrai l'invitation d'agenda pour la revue de vendredi."
      },
      tip: "All done! Your notes are clean and ready to share.",
      notes: [{ type: "action", owner: "Daniel", text: "Send the calendar invite for the Friday review", due: "Before Fri" }]
    }
  ];

  const LANG_NAMES = { en: "English", af: "Afrikaans", es: "Español", fr: "Français", off: "No translation" };
  const STREAM_SECONDS = 1.4;
  const AUTO_FINISH_SECONDS = 31.6;

  // ---------- Elements ----------
  const $ = (sel) => document.querySelector(sel);
  const el = {
    timer: $("#timer"),
    statusPill: $("#statusPill"),
    liveBadge: $("#liveBadge"),
    recBtn: $("#recBtn"),
    recTitle: $("#recTitle"),
    recHint: $("#recHint"),
    stopBtn: $("#stopBtn"),
    sourceLang: $("#sourceLang"),
    targetLang: $("#targetLang"),
    swapBtn: $("#swapBtn"),
    langPair: $("#langPair"),
    tipText: $("#tipText"),
    aiChip: $("#aiChip"),
    notesEmpty: $("#notesEmpty"),
    summaryList: $("#summaryList"),
    decisionsList: $("#decisionsList"),
    actionsList: $("#actionsList"),
    transcriptBody: $("#transcriptBody"),
    transcriptEmpty: $("#transcriptEmpty"),
    clearBtn: $("#clearBtn"),
    wave: $("#wave"),
    toast: $("#toast"),
    waitlistForm: $("#waitlistForm"),
    formNote: $("#formNote")
  };

  // ---------- State ----------
  let state = "idle"; // idle | recording | paused | done
  let elapsed = 0; // active recording milliseconds
  let nextLineIndex = 0;
  let activeLine = null; // { data, lineEl, textEl, shownAt, finalized }
  let finalizedLines = []; // { data, lineEl }
  let lastTick = performance.now();
  let lastTimerText = "";

  // ---------- Helpers ----------
  function pad(n) { return String(n).padStart(2, "0"); }
  function formatTime(ms) {
    const total = Math.floor(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return pad(m) + ":" + pad(s);
  }
  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("is-visible");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.toast.classList.remove("is-visible"), 3600);
  }

  // ---------- Translations ----------
  function shouldTranslate() {
    const src = el.sourceLang.value;
    const dst = el.targetLang.value;
    return dst !== "off" && dst !== src && dst !== "en";
  }

  function translationFor(data) {
    const dst = el.targetLang.value;
    if (dst === "off" || dst === el.sourceLang.value) return null;
    if (dst === "en") return data.text;
    return data.tr[dst] || null;
  }

  function applyTranslation(lineEl, data) {
    const existing = lineEl.querySelector(".t-translation");
    if (existing) existing.remove();
    const text = translationFor(data);
    if (!text) return;
    const main = lineEl.querySelector(".t-main");
    const node = document.createElement("div");
    node.className = "t-translation";
    node.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1 15.93A8 8 0 0 1 4 10c0-.62.07-1.22.2-1.8L9 13.2v1a2 2 0 0 0 2 2v1.73Zm5.9-2.19A2 2 0 0 0 15 14h-1v-3a1 1 0 0 0-1-1H8v-2h2a1 1 0 0 0 1-1V6h2a2 2 0 0 1 2 2v1h1a2 2 0 0 1 2 2v3.74Z"/></svg>';
    const span = document.createElement("span");
    span.textContent = text;
    node.appendChild(span);
    main.appendChild(node);
  }

  function updateTranslations() {
    finalizedLines.forEach(({ data, lineEl }) => applyTranslation(lineEl, data));
    updateLangPair();
  }

  function updateLangPair() {
    const src = el.sourceLang.value;
    const dst = el.targetLang.value;
    if (dst === "off") {
      el.langPair.textContent = LANG_NAMES[src].toUpperCase() + " · LIVE";
    } else {
      el.langPair.textContent = LANG_NAMES[src].slice(0, 2).toUpperCase() + " → " + LANG_NAMES[dst].slice(0, 2).toUpperCase();
    }
  }

  // ---------- Notes ----------
  function addNote(note) {
    el.notesEmpty.hidden = true;
    const group = document.querySelector('.note-group[data-group="' +
      (note.type === "action" ? "actions" : note.type === "decision" ? "decisions" : "summary") + '"]');
    group.hidden = false;

    document.querySelectorAll(".note-group li.is-new").forEach((li) => li.classList.remove("is-new"));

    const li = document.createElement("li");
    li.classList.add("is-new");
    if (note.type === "action") {
      const owner = document.createElement("span");
      owner.className = "owner";
      owner.textContent = note.owner;
      li.appendChild(owner);
      li.appendChild(document.createTextNode(note.text + (note.due ? " · " + note.due : "")));
      el.actionsList.appendChild(li);
    } else {
      li.textContent = note.text;
      (note.type === "decision" ? el.decisionsList : el.summaryList).appendChild(li);
    }

    const body = el.notesBody || document.querySelector(".notes-body");
    if (body) body.scrollTop = body.scrollHeight;
  }

  // ---------- Transcript ----------
  function createLineElement(data, timeLabel) {
    const sp = SPEAKERS[data.speaker];
    const line = document.createElement("div");
    line.className = "t-line is-current";
    line.innerHTML =
      '<div class="t-avatar" aria-hidden="true"></div>' +
      '<div class="t-main">' +
      '  <div class="t-meta">' +
      '    <span class="t-name"></span>' +
      '    <span class="t-role"></span>' +
      '    <span class="t-time"></span>' +
      "  </div>" +
      '  <p class="t-text"></p>' +
      "</div>";
    const avatar = line.querySelector(".t-avatar");
    avatar.style.background = sp.color;
    avatar.textContent = sp.initials;
    line.querySelector(".t-name").textContent = sp.name;
    line.querySelector(".t-role").textContent = sp.role;
    line.querySelector(".t-time").textContent = timeLabel;
    return line;
  }

  function scrollTranscript() {
    el.transcriptBody.scrollTop = el.transcriptBody.scrollHeight;
  }

  function startLine(data) {
    el.transcriptEmpty.hidden = true;
    document.querySelectorAll(".t-line.is-current").forEach((n) => n.classList.remove("is-current"));

    const lineEl = createLineElement(data, formatTime(elapsed));
    el.transcriptBody.appendChild(lineEl);
    const textEl = lineEl.querySelector(".t-text");
    const words = data.text.split(" ");
    textEl.innerHTML = '<span class="caret"></span>';
    el.tipText.textContent = data.tip;
    activeLine = { data, lineEl, textEl, words, shownAt: elapsed, finalized: false };
    scrollTranscript();
  }

  function updateStreamingLine() {
    if (!activeLine || activeLine.finalized) return;
    const { words, shownAt, textEl } = activeLine;
    const fraction = clamp((elapsed - shownAt) / (STREAM_SECONDS * 1000), 0, 1);
    const count = Math.max(1, Math.ceil(fraction * words.length));
    textEl.textContent = words.slice(0, count).join(" ");
    const caret = document.createElement("span");
    caret.className = "caret";
    textEl.appendChild(caret);
    if (fraction >= 1) finalizeLine();
  }

  function finalizeLine() {
    const current = activeLine;
    if (!current || current.finalized) return;
    current.finalized = true;
    current.textEl.textContent = current.data.text;
    applyTranslation(current.lineEl, current.data);
    finalizedLines.push({ data: current.data, lineEl: current.lineEl });
    (current.data.notes || []).forEach(addNote);
    scrollTranscript();
    activeLine = null;
  }

  // ---------- UI state ----------
  function applyStateUI() {
    const isRec = state === "recording";
    const isPaused = state === "paused";
    const isDone = state === "done";

    el.recBtn.classList.toggle("is-live", isRec);
    el.statusPill.className = "status-pill" + (isRec ? " is-live" : isPaused ? " is-paused" : isDone ? " is-done" : "");
    el.statusPill.innerHTML = '<span class="pulse-dot"></span>' + (isRec ? "Live" : isPaused ? "Paused" : isDone ? "Saved" : "Ready");

    el.liveBadge.className = "live-badge" + (isRec ? " is-live" : isPaused ? " is-paused" : "");
    el.liveBadge.innerHTML = '<span class="live-dot"></span>' + (isRec ? "Recording" : isPaused ? "Paused" : isDone ? "Complete" : "Idle");

    el.aiChip.className = "ai-chip" + (isRec ? " is-working" : isDone ? " is-done" : "");
    el.aiChip.innerHTML = '<span class="sparkle">✦</span>' + (isRec ? "Rewriting notes…" : isDone ? "Notes ready ✓" : isPaused ? "Paused" : "Waiting");

    if (isRec) {
      el.recBtn.setAttribute("aria-label", "Pause recording");
      el.recTitle.textContent = "Giraffe is listening…";
      el.recHint.textContent = "Recording and rewriting notes in real time.";
      if (!activeLine) el.tipText.textContent = "I'm listening! Notes are rewriting on the right.";
    } else if (isPaused) {
      el.recBtn.setAttribute("aria-label", "Resume recording");
      el.recTitle.textContent = "Paused";
      el.recHint.textContent = "Take your time — Giraffe is waiting.";
      el.tipText.textContent = "Paused. Tap the mic whenever you're ready to continue.";
    } else if (isDone) {
      el.recBtn.setAttribute("aria-label", "Start a new recording");
      el.recTitle.textContent = "Meeting complete";
      el.recHint.textContent = "Notes and transcript saved to History.";
      el.tipText.textContent = "All done! Your notes are clean and ready to share.";
    } else {
      el.recBtn.setAttribute("aria-label", "Start recording");
      el.recTitle.textContent = "Ready when you are";
      el.recHint.textContent = "Click the mic to start the demo meeting.";
      el.tipText.textContent = "Hi! I'm Giraffe. Press record and I'll start listening.";
    }

    el.stopBtn.disabled = state === "idle" || isDone;
    updateLangPair();
  }

  function reset() {
    state = "idle";
    elapsed = 0;
    nextLineIndex = 0;
    activeLine = null;
    finalizedLines = [];
    lastTimerText = "";
    el.timer.textContent = "00:00";

    el.summaryList.innerHTML = "";
    el.decisionsList.innerHTML = "";
    el.actionsList.innerHTML = "";
    document.querySelectorAll(".note-group").forEach((g) => (g.hidden = true));
    el.notesEmpty.hidden = false;

    el.transcriptBody.querySelectorAll(".t-line").forEach((n) => n.remove());
    el.transcriptEmpty.hidden = false;

    applyStateUI();
  }

  // ---------- Actions ----------
  function startRecording() {
    if (state === "done") reset();
    state = "recording";
    lastTick = performance.now();
    applyStateUI();
  }

  function pauseRecording() {
    state = "paused";
    applyStateUI();
  }

  function resumeRecording() {
    state = "recording";
    lastTick = performance.now();
    applyStateUI();
  }

  function finishMeeting() {
    if (state === "idle" || state === "done") return;
    if (activeLine && !activeLine.finalized) finalizeLine();
    state = "done";
    applyStateUI();
    const count = finalizedLines.length;
    showToast(
      count > 0
        ? "Meeting saved — notes and transcript are ready to share ✨"
        : "Meeting ended — nothing was recorded this time."
    );
  }

  // ---------- Tick / simulation ----------
  function tick() {
    const now = performance.now();
    const delta = now - lastTick;
    lastTick = now;

    if (state === "recording") {
      elapsed += delta;

      const timeText = formatTime(elapsed);
      if (timeText !== lastTimerText) {
        lastTimerText = timeText;
        el.timer.textContent = timeText;
      }

      // start next line when due
      if (nextLineIndex < LINES.length && elapsed >= LINES[nextLineIndex].startAt * 1000) {
        startLine(LINES[nextLineIndex]);
        nextLineIndex += 1;
      }

      updateStreamingLine();

      if (elapsed >= AUTO_FINISH_SECONDS * 1000) finishMeeting();
    }
  }

  // ---------- Waveform canvas ----------
  const waveCtx = el.wave.getContext("2d");
  let waveDpr = 1;
  let waveW = 0;
  let waveH = 0;
  let barHeights = [];

  function resizeWave() {
    const rect = el.wave.getBoundingClientRect();
    waveDpr = window.devicePixelRatio || 1;
    waveW = Math.max(1, rect.width);
    waveH = Math.max(1, rect.height);
    el.wave.width = Math.round(waveW * waveDpr);
    el.wave.height = Math.round(waveH * waveDpr);
    waveCtx.setTransform(waveDpr, 0, 0, waveDpr, 0, 0);
    barHeights = new Array(BAR_COUNT).fill(4);
  }

  const BAR_COUNT = 48;

  function drawWave(now) {
    requestAnimationFrame(drawWave);
    if (!waveW || !waveH || !barHeights.length) return;

    waveCtx.clearRect(0, 0, waveW, waveH);

    const t = elapsed / 1000;
    const perf = now / 1000;
    const isRec = state === "recording";
    const isPaused = state === "paused";
    const isDone = state === "done";

    const speaking = isRec ? (activeLine ? 1 : 0.62) : 0;
    const idle = 0.22 + 0.06 * Math.sin(perf * 1.4);

    const gap = 3.5;
    const barW = (waveW - gap * (BAR_COUNT - 1)) / BAR_COUNT;
    const maxH = waveH * 0.92;

    const grad = waveCtx.createLinearGradient(0, 0, waveW, 0);
    if (isPaused || isDone) {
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
        const wave =
          Math.abs(Math.sin(t * 5.2 + i * 0.55)) * 0.55 +
          Math.abs(Math.sin(t * 2.7 + i * 1.17)) * 0.3 +
          Math.abs(Math.sin(t * 9.1 + i * 0.29)) * 0.15;
        const env = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.1 + i * 0.09));
        target = Math.max(4, maxH * speaking * wave * env);
      } else if (isPaused) {
        target = 4;
      } else if (isDone) {
        target = 4;
      } else {
        const wave = Math.abs(Math.sin(perf * 1.5 + i * 0.45)) * 0.5 + 0.5;
        target = Math.max(4, maxH * idle * wave * 0.55);
      }
      barHeights[i] += (target - barHeights[i]) * (isRec ? 0.3 : 0.12);
      const h = clamp(barHeights[i], 4, maxH);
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

  // ---------- Event wiring ----------
  el.recBtn.addEventListener("click", () => {
    if (state === "idle" || state === "done") startRecording();
    else if (state === "recording") pauseRecording();
    else if (state === "paused") resumeRecording();
  });

  el.stopBtn.addEventListener("click", finishMeeting);

  el.clearBtn.addEventListener("click", () => {
    reset();
    showToast("Cleared — ready for a fresh meeting.");
  });

  el.sourceLang.addEventListener("change", updateTranslations);
  el.targetLang.addEventListener("change", updateTranslations);

  el.swapBtn.addEventListener("click", () => {
    const src = el.sourceLang.value;
    const dst = el.targetLang.value;
    if (dst === "off") {
      el.sourceLang.value = src === "en" ? "af" : "en";
    } else {
      el.sourceLang.value = dst;
      el.targetLang.value = src;
    }
    updateTranslations();
  });

  document.querySelectorAll(".side-item").forEach((item) => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".side-item").forEach((i) => i.classList.remove("is-active"));
      item.classList.add("is-active");
    });
  });

  el.waitlistForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const email = $("#email").value.trim();
    if (!email) return;
    el.formNote.textContent = "You're on the list! We'll reach out at " + email + " when early access opens.";
    el.formNote.classList.add("is-success");
    const btn = el.waitlistForm.querySelector("button");
    btn.textContent = "You're in ✓";
    btn.disabled = true;
  });

  // ---------- Init ----------
  applyStateUI();
  resizeWave();
  if ("ResizeObserver" in window) {
    new ResizeObserver(resizeWave).observe(el.wave);
  } else {
    window.addEventListener("resize", resizeWave);
  }
  setInterval(tick, 50);
  requestAnimationFrame(drawWave);
})();
