/* ============================================================
   Giraffe export helpers — text, minutes, PDF, print and share.
   Shared by the studio app and the read-only share page.
   ============================================================ */

(function () {
  "use strict";

  const SPEAKER_LABELS = { me: "Me", them: "Them", speaker: "Speaker" };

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

  function hasAnyNotes(n) {
    return !!(n.summary.length || n.decisions.length || n.actions.length);
  }

  function formatDate(sec, short = false) {
    if (!sec) return "";
    try {
      return new Intl.DateTimeFormat(undefined, {
        weekday: short ? undefined : "short",
        day: "numeric",
        month: short ? "short" : "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(sec * 1000));
    } catch {
      return new Date(sec * 1000).toLocaleString();
    }
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function formatDuration(ms) {
    const total = Math.floor(Math.max(0, ms || 0) / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function formatClock(ms) {
    return formatDuration(ms);
  }

  function speakerLabel(speaker) {
    return SPEAKER_LABELS[speaker] || "Speaker";
  }

  function metaLine(meeting) {
    const parts = [formatDate(meeting.startedAt)];
    if (meeting.durationMs) parts.push(formatDuration(meeting.durationMs));
    return parts.filter(Boolean).join(" · ");
  }

  function expiryLine(meeting) {
    if (!meeting.expiresAt) return "";
    return `Automatically deleted after ${formatDate(meeting.expiresAt)}`;
  }

  function safeFilename(title, suffix = "", ext = "txt") {
    const base = String(title || "giraffe-meeting")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .toLowerCase() || "giraffe-meeting";
    const tail = suffix ? `-${suffix}` : "";
    return `${base}${tail}.${ext}`;
  }

  // ---------------- Plain text exports ----------------

  function linesMinutes(data) {
    const { meeting = {}, notes = {} } = data || {};
    const n = normalizeNotes(notes);
    const lines = [];
    lines.push(`Giraffe — Meeting minutes`);
    lines.push(meeting.title || "Untitled meeting");
    if (metaLine(meeting)) lines.push(metaLine(meeting));
    lines.push("");
    if (!hasAnyNotes(n)) {
      lines.push("No notes were captured for this meeting.");
    } else {
      if (n.summary.length) {
        lines.push("SUMMARY");
        for (const item of n.summary) lines.push(`- ${item}`);
        lines.push("");
      }
      if (n.decisions.length) {
        lines.push("DECISIONS");
        for (const item of n.decisions) lines.push(`- ${item}`);
        lines.push("");
      }
      if (n.actions.length) {
        lines.push("ACTION ITEMS");
        for (const item of n.actions) {
          const owner = item.owner ? `[${item.owner}] ` : "";
          const due = item.due ? ` (${item.due})` : "";
          lines.push(`- ${owner}${item.text}${due}`);
        }
        lines.push("");
      }
    }
    if (meeting.ownerName) lines.push(`Shared by ${meeting.ownerName}`);
    const expiry = expiryLine(meeting);
    if (expiry) lines.push(expiry);
    lines.push("Exported from Giraffe");
    return lines;
  }

  function minutesText(data) {
    return linesMinutes(data).join("\n") + "\n";
  }

  function linesTranscript(data) {
    const { meeting = {}, segments = [] } = data || {};
    const lines = [];
    lines.push(`Giraffe — Transcript`);
    lines.push(meeting.title || "Untitled meeting");
    if (metaLine(meeting)) lines.push(metaLine(meeting));
    lines.push("");
    if (!segments.length) {
      lines.push("No transcript was captured for this meeting.");
    } else {
      for (const seg of segments) {
        const time = formatClock(seg.startMs || 0);
        lines.push(`[${time}] ${speakerLabel(seg.speaker)}: ${seg.text || ""}`);
        if (seg.translation) lines.push(`    -> ${seg.translation}`);
      }
    }
    const expiry = expiryLine(meeting);
    if (expiry) {
      lines.push("");
      lines.push(expiry);
    }
    lines.push("Exported from Giraffe");
    return lines;
  }

  function transcriptText(data) {
    return linesTranscript(data).join("\n") + "\n";
  }

  // ---------------- Download helpers ----------------

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function downloadMinutes(data) {
    const filename = safeFilename(data?.meeting?.title, "minutes", "txt");
    downloadBlob(new Blob([minutesText(data)], { type: "text/plain;charset=utf-8" }), filename);
    return filename;
  }

  function downloadTranscript(data) {
    const filename = safeFilename(data?.meeting?.title, "transcript", "txt");
    downloadBlob(new Blob([transcriptText(data)], { type: "text/plain;charset=utf-8" }), filename);
    return filename;
  }

  // ---------------- Printable HTML (Save as PDF via print) ----------------

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function buildPrintHtml(data) {
    const { meeting = {}, notes = {}, segments = [] } = data || {};
    const n = normalizeNotes(notes);
    const title = escapeHtml(meeting.title || "Untitled meeting");

    let notesHtml = "";
    if (!hasAnyNotes(n)) {
      notesHtml = '<p class="muted">No notes were captured for this meeting.</p>';
    } else {
      if (n.summary.length) {
        notesHtml += `<section class="block"><h2>Summary</h2><ul>${n.summary
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join("")}</ul></section>`;
      }
      if (n.decisions.length) {
        notesHtml += `<section class="block"><h2>Decisions</h2><ul>${n.decisions
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join("")}</ul></section>`;
      }
      if (n.actions.length) {
        notesHtml += `<section class="block"><h2>Action items</h2><ul class="actions">${n.actions
          .map((item) => {
            const owner = item.owner ? `<span class="owner">${escapeHtml(item.owner)}</span>` : "";
            const due = item.due ? `<span class="due"> · ${escapeHtml(item.due)}</span>` : "";
            return `<li><span class="box"></span>${owner}${escapeHtml(item.text)}${due}</li>`;
          })
          .join("")}</ul></section>`;
      }
    }

    let transcriptHtml = "";
    if (!segments.length) {
      transcriptHtml = '<p class="muted">No transcript was captured for this meeting.</p>';
    } else {
      transcriptHtml = segments
        .map((seg) => {
          const label = speakerLabel(seg.speaker);
          const time = formatClock(seg.startMs || 0);
          const translation = seg.translation
            ? `<div class="translation">${escapeHtml(seg.translation)}</div>`
            : "";
          return `<div class="line"><div class="line-meta"><strong>${escapeHtml(label)}</strong><span>${time}</span></div><div class="line-text">${escapeHtml(seg.text || "")}</div>${translation}</div>`;
        })
        .join("");
    }

    const ownerLine = meeting.ownerName ? `Shared read-only by ${escapeHtml(meeting.ownerName)}.` : "";
    const expiry = expiryLine(meeting);

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${title} — Giraffe</title>
<base href="${escapeHtml(typeof location !== "undefined" && location.origin ? location.origin : "")}/" />
<link rel="stylesheet" href="/assets/fonts/fonts.css" />
<style>
  :root { --ink:#3E2C1C; --muted:#8C6D4A; --line:#FFE2A6; --purple:#7C4DDB; --coral:#E8623A; --cream:#FFFCF5; }
  @page { size: A4; margin: 16mm 14mm 18mm; }
  * { box-sizing: border-box; }
  body { margin:0; color:var(--ink); font-family:"Nunito","Segoe UI",system-ui,sans-serif; font-size:11pt; line-height:1.5; background:#fff; }
  .page { max-width: 760px; margin: 0 auto; padding: 28px 26px 40px; }
  .brand { display:flex; align-items:center; gap:8px; font-family:"Baloo 2","Trebuchet MS",sans-serif; font-weight:800; font-size:16pt; color:var(--ink); }
  .brand img { width:30px; height:30px; border-radius:8px; }
  .kicker { display:inline-block; margin-top:16px; padding:3px 10px; border-radius:999px; background:#EFE7FF; color:var(--purple); font-size:8pt; font-weight:800; letter-spacing:.1em; text-transform:uppercase; }
  h1 { font-family:"Baloo 2","Trebuchet MS",sans-serif; font-size:25pt; line-height:1.08; margin:8px 0 6px; letter-spacing:-.01em; }
  .meta { color:var(--ink); font-weight:700; font-size:10pt; margin:0; }
  .sub { color:var(--muted); font-weight:600; font-size:9pt; margin:3px 0 0; }
  .rule { height:2px; background:linear-gradient(90deg,#FFD65E,#B794F6); border:0; margin:14px 0 18px; border-radius:2px; }
  h2 { font-family:"Baloo 2","Trebuchet MS",sans-serif; font-size:14pt; margin:0 0 7px; color:var(--ink); }
  .block { margin-bottom:16px; break-inside: avoid; }
  ul { margin:0; padding:0; list-style:none; }
  .block li { position:relative; padding-left:17px; margin:4px 0; font-weight:600; }
  .block li::before { content:""; position:absolute; left:2px; top:.52em; width:7px; height:7px; border-radius:50%; background:#FF9F4A; }
  .actions li::before { display:none; }
  .actions li { padding-left:22px; }
  .actions .box { position:absolute; left:0; top:.2em; width:12px; height:12px; border:1.8px solid #2BB3A3; border-radius:3px; }
  .owner { display:inline-block; background:#D8F5EF; color:#157A6E; border-radius:999px; padding:0 7px; margin-right:6px; font-size:8pt; font-weight:800; }
  .due { color:var(--muted); font-weight:700; }
  .transcript { margin-top:22px; }
  .line { padding:7px 0; border-bottom:1px dashed rgba(140,109,74,.28); break-inside: avoid; }
  .line-meta { display:flex; align-items:baseline; gap:8px; font-size:9pt; }
  .line-meta strong { font-weight:800; }
  .line-meta span { color:var(--muted); font-weight:700; }
  .line-text { font-weight:600; margin-top:1px; }
  .translation { color:var(--purple); font-size:9.5pt; font-weight:600; margin-top:3px; }
  .muted { color:var(--muted); font-weight:600; }
  footer { margin-top:22px; padding-top:10px; border-top:1px solid var(--line); color:var(--muted); font-size:8.5pt; font-weight:600; display:flex; justify-content:space-between; gap:14px; flex-wrap:wrap; }
  .print-bar { max-width:760px; margin:14px auto 0; padding:0 26px; }
  .print-bar button { border:0; border-radius:999px; padding:10px 18px; background:linear-gradient(135deg,#FF9F4A,#FFD65E); color:#3E2C1C; font:800 11pt "Nunito","Segoe UI",sans-serif; cursor:pointer; box-shadow:0 8px 18px -10px rgba(160,90,10,.55); }
  @media print { .page { max-width:none; padding:0; } .no-print { display:none !important; } }
</style>
</head>
<body>
  <div class="print-bar no-print"><button type="button" onclick="window.print()">🖨️ Print / Save as PDF</button></div>
  <div class="page">
    <div class="brand"><img src="/assets/logo-mark.svg" alt="" /> giraffe</div>
    <span class="kicker">Meeting minutes${meeting.ownerName ? " · shared" : ""}</span>
    <h1>${title}</h1>
    <p class="meta">${escapeHtml(metaLine(meeting))}</p>
    ${ownerLine ? `<p class="sub">${ownerLine}</p>` : ""}
    ${expiry ? `<p class="sub">${escapeHtml(expiry)}.</p>` : ""}
    <hr class="rule" />
    ${notesHtml}
    <section class="transcript">
      <h2>Transcript</h2>
      ${transcriptHtml}
    </section>
    <footer><span>Generated by Giraffe</span><span>${escapeHtml(expiry || "Private meeting notes")}</span></footer>
  </div>
</body>
</html>`;
  }

  function openPrint(data) {
    const win = window.open("", "_blank");
    if (!win) return false;
    win.document.open();
    win.document.write(buildPrintHtml(data));
    win.document.close();
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {}
    }, 450);
    return true;
  }

  // ---------------- Minimal PDF generator (text-based, Helvetica) ----------------

  function pdfCharMap() {
    return {
      "\u2019": "'", "\u2018": "'", "\u201C": '"', "\u201D": '"',
      "\u2013": "-", "\u2014": "-", "\u2026": "...", "\u2022": "-",
      "\u21B3": "->", "\u2192": "->", "\u00B7": "-", "\u00A0": " ",
      "\u2713": "v", "\u2715": "x", "\u2605": "*", "\u2726": "*",
      "\u201E": '"', "\u00AB": '"', "\u00BB": '"',
    };
  }
  const CHAR_MAP = pdfCharMap();

  function pdfSafeText(value) {
    const str = String(value == null ? "" : value);
    let out = "";
    for (const raw of str) {
      const mapped = CHAR_MAP[raw] != null ? CHAR_MAP[raw] : raw;
      for (const ch of mapped) {
        const code = ch.codePointAt(0);
        if (code === 10 || code === 13) out += " ";
        else if (code === 9) out += "    ";
        else if (code >= 32 && code <= 126) out += ch;
        else if (code >= 160 && code <= 255) out += ch; // Latin-1 / WinAnsi range
        // emoji and other symbols are omitted rather than breaking the PDF font
      }
    }
    return out;
  }

  function pdfEscape(str) {
    return String(str).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  }

  let measureCtx = null;
  function measureText(text, font, size) {
    if (measureCtx === null) {
      try {
        const canvas = document.createElement("canvas");
        measureCtx = canvas.getContext && canvas.getContext("2d");
      } catch {
        measureCtx = false;
      }
    }
    if (measureCtx) {
      measureCtx.font = `${font === "F2" ? "bold " : ""}${size}pt Helvetica, Arial, sans-serif`;
      return measureCtx.measureText(text).width;
    }
    return text.length * size * (font === "F2" ? 0.55 : 0.51);
  }

  function wrapPdfText(text, font, size, maxWidth) {
    const normalized = pdfSafeText(text);
    if (!normalized) return [""];
    const words = normalized.split(/\s+/).filter(Boolean);
    const lines = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measureText(candidate, font, size) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (measureText(word, font, size) <= maxWidth) {
          current = word;
        } else {
          // Break very long words character by character.
          let piece = "";
          for (const ch of word) {
            if (piece && measureText(piece + ch, font, size) > maxWidth) {
              lines.push(piece);
              piece = ch;
            } else {
              piece += ch;
            }
          }
          current = piece;
        }
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [""];
  }

  function buildPdfBytes(data) {
    const PAGE_W = 595.28;
    const PAGE_H = 841.89;
    const ML = 52;
    const MR = 52;
    const MT = 56;
    const MB = 54;
    const CONTENT_W = PAGE_W - ML - MR;
    const INK = "0.243 0.173 0.11";
    const MUTED = "0.55 0.43 0.31";
    const PURPLE = "0.486 0.302 0.859";
    const ORANGE = "0.91 0.38 0.18";

    const { meeting = {}, notes = {}, segments = [] } = data || {};
    const n = normalizeNotes(notes);

    const pages = [];
    let cmds = [];
    let y = 0;

    function newPage() {
      cmds = [];
      pages.push(cmds);
      y = PAGE_H - MT;
    }

    function ensure(height) {
      if (y - height < MB) newPage();
    }

    function drawText(text, x, yPos, font, size, color) {
      const safe = pdfEscape(pdfSafeText(text));
      if (!safe) return;
      cmds.push(
        `BT /${font} ${size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${yPos.toFixed(2)} Tm (${safe}) Tj ET`
      );
    }

    function writeWrapped(text, opts = {}) {
      const {
        font = "F1",
        size = 10.5,
        color = INK,
        x = ML,
        width = CONTENT_W,
        leading = size * 1.42,
        gap = 0,
      } = opts;
      const lines = wrapPdfText(text, font, size, width);
      for (const line of lines) {
        ensure(leading);
        drawText(line, x, y, font, size, color);
        y -= leading;
      }
      if (gap) y -= gap;
    }

    function rule() {
      ensure(14);
      cmds.push(
        `0.85 0.62 0.45 RG 0.8 w ${ML} ${y.toFixed(2)} m ${(PAGE_W - MR).toFixed(2)} ${y.toFixed(2)} l S`
      );
      y -= 14;
    }

    function sectionHeading(label) {
      ensure(26);
      y -= 6;
      drawText(label.toUpperCase(), ML, y, "F2", 8.8, PURPLE);
      y -= 13;
    }

    // Header
    newPage();
    drawText("GIRAFFE  ·  MEETING MINUTES", ML, y, "F2", 8.5, PURPLE);
    y -= 17;
    writeWrapped(meeting.title || "Untitled meeting", {
      font: "F2",
      size: 20,
      color: INK,
      leading: 24,
      gap: 3,
    });
    drawText(metaLine(meeting), ML, y, "F1", 9.4, INK);
    y -= 13;
    const ownerLine = meeting.ownerName ? `Shared read-only by ${meeting.ownerName}` : "";
    if (ownerLine) {
      drawText(ownerLine, ML, y, "F1", 8.8, MUTED);
      y -= 12;
    }
    const expiry = expiryLine(meeting);
    if (expiry) {
      drawText(expiry, ML, y, "F1", 8.8, MUTED);
      y -= 12;
    }
    rule();

    // Notes
    if (!hasAnyNotes(n)) {
      writeWrapped("No notes were captured for this meeting.", { color: MUTED, gap: 4 });
    } else {
      if (n.summary.length) {
        sectionHeading("Summary");
        for (const item of n.summary) writeWrapped(`-  ${item}`, { gap: 2 });
        y -= 4;
      }
      if (n.decisions.length) {
        sectionHeading("Decisions");
        for (const item of n.decisions) writeWrapped(`-  ${item}`, { gap: 2 });
        y -= 4;
      }
      if (n.actions.length) {
        sectionHeading("Action items");
        for (const item of n.actions) {
          const owner = item.owner ? `[${item.owner}] ` : "";
          const due = item.due ? ` (${item.due})` : "";
          writeWrapped(`-  ${owner}${item.text}${due}`, { gap: 2 });
        }
        y -= 4;
      }
    }

    // Transcript
    sectionHeading("Transcript");
    if (!segments.length) {
      writeWrapped("No transcript was captured for this meeting.", { color: MUTED });
    } else {
      for (const seg of segments) {
        const label = speakerLabel(seg.speaker);
        const time = formatClock(seg.startMs || 0);
        writeWrapped(`[${time}] ${label}: ${seg.text || ""}`, { size: 9.8, color: INK, leading: 13.4 });
        if (seg.translation) {
          writeWrapped(`    -> ${seg.translation}`, { size: 9, color: PURPLE, leading: 12.4 });
        }
        y -= 4;
      }
    }

    // Footers
    const total = pages.length;
    pages.forEach((pageCmds, index) => {
      const footerColor = "0.55 0.43 0.31";
      pageCmds.push(
        `0.9 0.77 0.52 RG 0.6 w ${ML} 38 m ${(PAGE_W - MR).toFixed(2)} 38 l S`
      );
      pageCmds.push(
        `BT /F1 7.8 Tf ${footerColor} rg 1 0 0 1 ${ML} 27 Tm (${pdfEscape("Generated by Giraffe")}) Tj ET`
      );
      const pageLabel = `Page ${index + 1} of ${total}`;
      const w = measureText(pageLabel, "F1", 7.8);
      pageCmds.push(
        `BT /F1 7.8 Tf ${footerColor} rg 1 0 0 1 ${(PAGE_W - MR - w).toFixed(2)} 27 Tm (${pdfEscape(pageLabel)}) Tj ET`
      );
    });

    // Assemble PDF binary.
    function latin1Bytes(str) {
      const bytes = new Uint8Array(str.length);
      for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
      return bytes;
    }

    const parts = [];
    let length = 0;
    function pushBytes(bytes) {
      parts.push(bytes);
      length += bytes.length;
    }
    function pushStr(str) {
      pushBytes(latin1Bytes(str));
    }

    pushStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    const offsets = [];
    function addObject(num, bodyStr) {
      offsets[num] = length;
      pushStr(`${num} 0 obj\n${bodyStr}\nendobj\n`);
    }

    const pageCount = pages.length;
    const objectCount = 4 + pageCount * 2;
    const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
    addObject(1, "<< /Type /Catalog /Pages 2 0 R >>");
    addObject(2, `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
    addObject(
      3,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    );
    addObject(
      4,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    );

    pages.forEach((pageCmds, i) => {
      const pageNum = 5 + i * 2;
      const contentNum = 6 + i * 2;
      addObject(
        pageNum,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`
      );
      const contentBytes = latin1Bytes(pageCmds.join("\n"));
      offsets[contentNum] = length;
      pushStr(`${contentNum} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
      pushBytes(contentBytes);
      pushStr("\nendstream\nendobj\n");
    });

    const xrefOffset = length;
    let xref = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objectCount; i++) {
      xref += `${String(offsets[i] || 0).padStart(10, "0")} 00000 n \n`;
    }
    pushStr(xref);
    pushStr(
      `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );

    const output = new Uint8Array(length);
    let pos = 0;
    for (const part of parts) {
      output.set(part, pos);
      pos += part.length;
    }
    return output;
  }

  function pdfBlob(data) {
    return new Blob([buildPdfBytes(data)], { type: "application/pdf" });
  }

  function pdfFilename(data) {
    return safeFilename(data?.meeting?.title, "minutes", "pdf");
  }

  function downloadPdf(data) {
    const filename = pdfFilename(data);
    downloadBlob(pdfBlob(data), filename);
    return filename;
  }

  function canShareFile(file) {
    try {
      return !!(
        file &&
        navigator.canShare &&
        navigator.share &&
        navigator.canShare({ files: [file] })
      );
    } catch {
      return false;
    }
  }

  async function sharePdf(data) {
    const blob = pdfBlob(data);
    const filename = pdfFilename(data);
    const file = new File([blob], filename, { type: "application/pdf" });
    if (canShareFile(file)) {
      try {
        await navigator.share({
          files: [file],
          title: data?.meeting?.title || "Giraffe meeting minutes",
          text: `Meeting minutes — ${data?.meeting?.title || "Giraffe"}`,
        });
        return { shared: true };
      } catch (err) {
        if (err && err.name === "AbortError") return { shared: true, cancelled: true };
      }
    }
    downloadBlob(blob, filename);
    return { shared: false, downloaded: true, filename };
  }

  function whatsAppUrl(text) {
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  window.GiraffeExport = {
    normalizeNotes,
    hasAnyNotes,
    formatDate,
    formatDuration,
    formatClock,
    speakerLabel,
    metaLine,
    expiryLine,
    safeFilename,
    minutesText,
    transcriptText,
    downloadMinutes,
    downloadTranscript,
    downloadBlob,
    buildPrintHtml,
    openPrint,
    pdfBlob,
    pdfFilename,
    downloadPdf,
    sharePdf,
    canShareFile,
    whatsAppUrl,
    escapeHtml,
  };
})();
