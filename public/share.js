// Read-only shared meeting page.

(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const main = $("#shareMain");

  const SPEAKER_META = {
    me: { label: "Me", initials: "M", color: "linear-gradient(135deg,#EF6E4C,#F58D4B)" },
    them: { label: "Them", initials: "T", color: "linear-gradient(135deg,#2E8F7B,#46B39C)" },
    speaker: { label: "Speaker", initials: "S", color: "linear-gradient(135deg,#7D6AD6,#A08EF0)" },
  };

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
  function formatDate(sec) {
    if (!sec) return "";
    return new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(sec * 1000));
  }
  function normalizeNotes(input) {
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

  function renderError(title, detail) {
    main.innerHTML = "";
    const card = document.createElement("div");
    card.className = "card share-error";
    const img = document.createElement("img");
    img.src = "/assets/mascot.svg";
    img.alt = "";
    const h1 = document.createElement("h1");
    h1.textContent = title;
    const p = document.createElement("p");
    p.textContent = detail;
    const a = document.createElement("a");
    a.href = "/";
    a.className = "btn btn-primary";
    a.textContent = "Go to Giraffe";
    card.append(img, h1, p, a);
    main.appendChild(card);
  }

  function renderShare(payload) {
    const { meeting, notes, segments } = payload;
    const n = normalizeNotes(notes);
    document.title = `${meeting.title} · Shared by Giraffe`;

    main.innerHTML = "";
    const headerCard = document.createElement("div");
    headerCard.className = "card share-header-card";
    const label = document.createElement("span");
    label.className = "kicker";
    label.textContent = "Shared meeting notes";
    const h1 = document.createElement("h1");
    h1.textContent = meeting.title;
    const meta = document.createElement("p");
    meta.className = "share-meta";
    meta.textContent = [formatDate(meeting.startedAt), formatDuration(meeting.durationMs)].filter(Boolean).join(" · ");
    const byline = document.createElement("p");
    byline.className = "share-byline";
    byline.textContent = meeting.ownerName
      ? `Shared read-only by ${meeting.ownerName}.`
      : "Shared read-only.";
    const expiry = document.createElement("p");
    expiry.className = "share-expiry";
    expiry.textContent = `This link and its meeting are automatically deleted on ${formatDate(meeting.expiresAt)}.`;
    headerCard.append(label, h1, meta, byline, expiry);

    // Export & share controls (no audio on public share pages)
    const actions = document.createElement("div");
    actions.className = "detail-exports share-exports";
    actions.innerHTML = `
      <span class="export-title">📤 Export &amp; share</span>
      <div class="export-buttons">
        <button class="export-chip" type="button" data-export="minutes">📄 Minutes .txt</button>
        <button class="export-chip" type="button" data-export="transcript">💬 Transcript .txt</button>
        <button class="export-chip" type="button" data-export="pdf">📕 Download PDF</button>
        <button class="export-chip" type="button" data-export="print">🖨️ Print / Save PDF</button>
        <button class="export-chip" type="button" data-export="share-pdf">📤 Share PDF</button>
        <button class="export-chip chip-whatsapp" type="button" data-export="whatsapp">🟢 WhatsApp</button>
        <button class="export-chip" type="button" data-export="share-link">📲 Share link</button>
      </div>
      <p class="export-note" id="exportNote">Share PDF or the link with WhatsApp, or print / save as PDF.</p>
    `;
    headerCard.appendChild(actions);

    const note = actions.querySelector("#exportNote");
    const setNote = (message) => {
      if (note) note.textContent = message;
    };
    const exportApi = window.GiraffeExport;
    const shareUrl = location.href.split("#")[0];
    actions.querySelectorAll("[data-export]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const kind = btn.getAttribute("data-export");
        try {
          if (kind === "minutes") {
            exportApi.downloadMinutes(payload);
            setNote("Minutes downloaded as text.");
          } else if (kind === "transcript") {
            exportApi.downloadTranscript(payload);
            setNote("Transcript downloaded as text.");
          } else if (kind === "pdf") {
            exportApi.downloadPdf(payload);
            setNote("PDF downloaded.");
          } else if (kind === "print") {
            if (exportApi.openPrint(payload)) {
              setNote('Print view opened — choose "Save as PDF" on phones.');
            } else {
              setNote("Allow pop-ups to open the print view.");
            }
          } else if (kind === "share-pdf") {
            setNote("Preparing PDF…");
            const result = await exportApi.sharePdf(payload);
            if (result && result.downloaded) {
              setNote("PDF downloaded — attach it in WhatsApp.");
            } else if (result && result.shared && !result.cancelled) {
              setNote("PDF shared.");
            }
          } else if (kind === "whatsapp") {
            const message = `📝 ${meeting.title} — shared notes from Giraffe\n${shareUrl}`;
            const win = window.open(exportApi.whatsAppUrl(message), "_blank", "noopener");
            if (!win) location.href = exportApi.whatsAppUrl(message);
          } else if (kind === "share-link") {
            if (navigator.share) {
              try {
                await navigator.share({
                  title: `${meeting.title} — Giraffe notes`,
                  text: "Shared meeting notes from Giraffe",
                  url: shareUrl,
                });
                setNote("Link shared.");
                return;
              } catch (err) {
                if (err && err.name === "AbortError") return;
              }
            }
            try {
              await navigator.clipboard.writeText(shareUrl);
              setNote("Link copied — paste it in WhatsApp.");
            } catch {
              setNote("Copy the page link from the address bar to share it.");
            }
          }
        } catch (err) {
          setNote(err.message || "Something went wrong. Please try again.");
        }
      });
    });

    const grid = document.createElement("div");
    grid.className = "share-grid";

    const notesCard = document.createElement("section");
    notesCard.className = "card share-notes-card";
    const notesTitle = document.createElement("h2");
    notesTitle.textContent = "Notes";
    notesCard.appendChild(notesTitle);
    if (!n.summary.length && !n.decisions.length && !n.actions.length) {
      const p = document.createElement("p");
      p.className = "muted-line";
      p.textContent = "No notes were generated for this meeting.";
      notesCard.appendChild(p);
    } else {
      for (const [heading, items, isActions] of [
        ["Summary", n.summary, false],
        ["Decisions", n.decisions, false],
        ["Action items", n.actions, true],
      ]) {
        if (!items.length) continue;
        const group = document.createElement("div");
        group.className = "note-group detail-note-group";
        const h5 = document.createElement("h5");
        h5.textContent = heading;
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
        notesCard.appendChild(group);
      }
    }

    const transcriptCard = document.createElement("section");
    transcriptCard.className = "card share-transcript-card";
    const trTitle = document.createElement("h2");
    trTitle.textContent = "Transcript";
    transcriptCard.appendChild(trTitle);
    const trBody = document.createElement("div");
    trBody.className = "share-transcript";
    if (!segments.length) {
      const p = document.createElement("p");
      p.className = "muted-line";
      p.textContent = "No transcript was captured for this meeting.";
      trBody.appendChild(p);
    } else {
      for (const seg of segments) {
        const metaSp = SPEAKER_META[seg.speaker] || SPEAKER_META.speaker;
        const line = document.createElement("div");
        line.className = "t-line";

        const avatar = document.createElement("div");
        avatar.className = "t-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.style.background = metaSp.color;
        avatar.textContent = metaSp.initials;

        const content = document.createElement("div");
        content.className = "t-main";
        const metaRow = document.createElement("div");
        metaRow.className = "t-meta";
        const name = document.createElement("span");
        name.className = "t-name";
        name.textContent = metaSp.label;
        const time = document.createElement("span");
        time.className = "t-time";
        time.textContent = formatDuration(seg.startMs || 0);
        metaRow.append(name, time);

        const text = document.createElement("p");
        text.className = "t-text";
        text.textContent = seg.text || "";
        content.append(metaRow, text);

        if (seg.translation) {
          const tr = document.createElement("div");
          tr.className = "t-translation";
          const span = document.createElement("span");
          span.textContent = seg.translation;
          tr.appendChild(span);
          content.appendChild(tr);
        }
        line.append(avatar, content);
        trBody.appendChild(line);
      }
    }
    transcriptCard.appendChild(trBody);

    grid.append(notesCard, transcriptCard);
    main.append(headerCard, grid);
  }

  async function boot() {
    const match = location.pathname.match(/^\/s\/([A-Za-z0-9_-]+)\/?$/);
    const token = match ? match[1] : new URLSearchParams(location.search).get("t");
    if (!token) {
      renderError("This link looks incomplete", "Ask for a fresh share link from the person who recorded the meeting.");
      return;
    }
    try {
      const res = await fetch(`/api/share/${encodeURIComponent(token)}`);
      let data = null;
      try {
        data = await res.json();
      } catch {}
      if (!res.ok) {
        if (res.status === 410) {
          renderError("This shared meeting has expired", "Meetings and their share links are automatically deleted 7 days after they end.");
        } else if (res.status === 404) {
          renderError("This link isn't active anymore", "It may have been revoked, or the meeting was deleted by its owner.");
        } else {
          renderError("Couldn't open this meeting", data?.error || "Please try again in a moment.");
        }
        return;
      }
      renderShare(data);
    } catch {
      renderError("Couldn't reach Giraffe", "Check your connection and try refreshing the page.");
    }
  }

  boot();
})();
