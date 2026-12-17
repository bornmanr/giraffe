// Giraffe's Classroom — diegetic world interactions.

(function () {
  "use strict";

  document.documentElement.classList.add("js");

  const $ = (sel) => document.querySelector(sel);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------------- Confetti ----------------
  const confettiLayer = $("#worldConfetti");
  const CONFETTI_COLORS = ["#FFD65E", "#FF9F4A", "#B794F6", "#7C4DDB", "#2BB3A3", "#FF8F66", "#BEE7FF"];

  function launchConfetti(count = 60) {
    if (!confettiLayer) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (let i = 0; i < count; i++) {
      const piece = document.createElement("span");
      piece.className = "confetti-piece";
      piece.style.setProperty("--x", `${Math.random() * 100}%`);
      piece.style.setProperty("--delay", `${Math.random() * 0.4}s`);
      piece.style.setProperty("--drift", `${(Math.random() - 0.5) * 200}px`);
      piece.style.setProperty("--spin", `${360 + Math.random() * 720}deg`);
      piece.style.setProperty("--color", CONFETTI_COLORS[i % CONFETTI_COLORS.length]);
      piece.style.width = `${6 + Math.random() * 8}px`;
      piece.style.height = `${8 + Math.random() * 10}px`;
      if (i % 4 === 0) piece.style.borderRadius = "50%";
      confettiLayer.appendChild(piece);
      setTimeout(() => piece.remove(), 3200);
    }
  }

  // ---------------- Scroll reveals ----------------
  const revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.15 }
    );
    revealEls.forEach((el) => observer.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("is-visible"));
  }

  // ---------------- Hero giraffe ----------------
  const giraffeBtn = $("#giraffeBtn");
  const heroBubble = $("#heroBubble");

  const heroLines = [
    "Hi! I'm Giraffe. I take notes while you teach!",
    "I speak English and Afrikaans — just pick your languages!",
    "Press record and I'll listen carefully. Promise!",
    "My notes rewrite themselves while you're still talking!",
    "Share the notes with a colleague in one little link!",
    "Everything I record disappears after 7 days. Top secret!",
  ];
  let heroLineIndex = 0;
  let lastManualClick = 0;

  function sayHeroLine(line, pop = true) {
    if (!heroBubble) return;
    heroBubble.textContent = line;
    const tail = document.createElement("span");
    tail.className = "bubble-tail";
    tail.setAttribute("aria-hidden", "true");
    heroBubble.appendChild(tail);
    if (pop) {
      heroBubble.classList.remove("pop");
      void heroBubble.offsetWidth;
      heroBubble.classList.add("pop");
    }
  }

  if (giraffeBtn) {
    giraffeBtn.addEventListener("click", () => {
      lastManualClick = Date.now();
      heroLineIndex = (heroLineIndex + 1) % heroLines.length;
      sayHeroLine(heroLines[heroLineIndex]);
      giraffeBtn.classList.remove("is-hoppy");
      void giraffeBtn.offsetWidth;
      giraffeBtn.classList.add("is-hoppy");
      launchConfetti(22);
      setTimeout(() => giraffeBtn.classList.remove("is-hoppy"), 750);
    });
  }

  setInterval(() => {
    if (document.hidden) return;
    if (Date.now() - lastManualClick < 9000) return;
    heroLineIndex = (heroLineIndex + 1) % heroLines.length;
    sayHeroLine(heroLines[heroLineIndex]);
  }, 6500);

  // ---------------- Notebook demo ----------------
  const micBtn = $("#micBtn");
  const micLabel = $("#micLabel");
  const deskDemo = $(".desk-demo");
  const demoStatus = $("#demoStatus");
  const demoWave = $("#demoWave");
  const demoTranscript = $("#demoTranscript");
  const demoNotes = $("#demoNotes");
  const demoBubble = $("#demoBubble");

  // Build the waveform bars.
  if (demoWave) {
    for (let i = 0; i < 30; i++) {
      const bar = document.createElement("span");
      bar.style.animationDelay = `${(i % 7) * 0.09}s`;
      bar.style.animationDuration = `${0.65 + (i % 5) * 0.08}s`;
      demoWave.appendChild(bar);
    }
  }

  const demoLines = [
    {
      speaker: "Teacher",
      text: "Good morning everyone! The school concert is on Friday and tickets are selling fast.",
      translation: "Goeiemôre almal! Die skoolkonsert is Vrydag en kaartjies verkoop vinnig.",
      note: { type: "summary", text: "School concert is on Friday; tickets are selling fast." },
    },
    {
      speaker: "Teacher",
      text: "I'll finish the classroom decorations by Wednesday.",
      translation: "Ek sal die klaskamer-versierings teen Woensdag klaarmaak.",
      note: { type: "action", text: "Finish classroom decorations — Wednesday" },
    },
    {
      speaker: "Teacher",
      text: "Let's keep the library open late on Thursdays for exam week.",
      translation: "Kom ons hou die biblioteek Donderdae langer oop vir eksamenweek.",
      note: { type: "decision", text: "Library open late on Thursdays during exam week." },
    },
    {
      speaker: "Teacher",
      text: "Great idea! I'll share the new timetable with parents tomorrow.",
      translation: "Goeie idee! Ek deel môre die nuwe rooster met die ouers.",
      note: { type: "action", text: "Share the new timetable with parents — tomorrow" },
    },
  ];

  function setDemoBubble(text) {
    if (!demoBubble) return;
    demoBubble.textContent = text;
    const tail = document.createElement("span");
    tail.className = "bubble-tail";
    tail.setAttribute("aria-hidden", "true");
    demoBubble.appendChild(tail);
    demoBubble.classList.remove("pop");
    void demoBubble.offsetWidth;
    demoBubble.classList.add("pop");
  }

  function addDemoNote(note) {
    const placeholder = demoNotes.querySelector(".demo-placeholder");
    if (placeholder) placeholder.remove();
    const li = document.createElement("li");
    if (note.type === "action") li.classList.add("action");
    li.textContent = note.text;
    demoNotes.appendChild(li);
  }

  let demoRunning = false;

  async function runDemo() {
    if (demoRunning) return;
    demoRunning = true;
    micBtn.disabled = true;
    micLabel.textContent = "Listening…";
    deskDemo.classList.add("is-listening");
    demoStatus.textContent = "Listening…";
    demoStatus.className = "demo-status is-live";
    demoNotes.innerHTML = '<li class="demo-placeholder">Giraffe is listening and writing…</li>';
    setDemoBubble("I'm listening! Talk to me…");
    demoTranscript.textContent = "…";

    for (const line of demoLines) {
      // Type out the transcript line.
      demoTranscript.innerHTML = "";
      const speaker = document.createElement("span");
      speaker.className = "speaker";
      speaker.textContent = `${line.speaker}:`;
      const textSpan = document.createElement("span");
      demoTranscript.append(speaker, textSpan);

      const words = line.text.split(" ");
      for (let i = 0; i < words.length; i++) {
        textSpan.textContent += (i === 0 ? "" : " ") + words[i];
        await sleep(38);
      }

      await sleep(180);
      const tr = document.createElement("span");
      tr.className = "translation";
      tr.textContent = "🌍 " + line.translation;
      demoTranscript.appendChild(tr);

      await sleep(520);
      addDemoNote(line.note);
      setDemoBubble("Ooh, I'm writing that down!");
      await sleep(520);
    }

    deskDemo.classList.remove("is-listening");
    demoStatus.textContent = "Saved!";
    demoStatus.className = "demo-status is-done";
    setDemoBubble("All done! Notes ready in a jiffy!");
    micLabel.textContent = "Try again";
    micBtn.disabled = false;
    launchConfetti(70);
    demoRunning = false;
  }

  if (micBtn) micBtn.addEventListener("click", runDemo);
})();
