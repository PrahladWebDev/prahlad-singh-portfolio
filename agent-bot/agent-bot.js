/**
 * Floating 3D assistant for the portfolio.
 *
 * This file is small and loads with the page. The 3D model (bot-3d.js) is
 * fetched only after the page has finished loading. Visitors who prefer
 * reduced motion, save data or have no WebGL get a still picture of the
 * same drone; the chat works either way.
 *
 * Voice: the lines that never change are small recordings (voice/, made by
 * src/make-voice.py). Answers are read aloud with the browser's own speech, and
 * the microphone button takes a spoken question. Where a browser lacks one of
 * them, its button is simply not shown.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var BASE = script.src.replace(/agent-bot\.js.*$/, '');
  var VERSION = (script.src.match(/\?.*$/) || [''])[0];
  var AGENT = script.dataset.agent || 'https://aiagent.prahladsingh.in';
  var STORE = 'prahlad-agent-chat';
  var MAX = 500; // the agent refuses longer questions
  var CHIPS = ['What is his latest project?', 'Where does he work now?', 'What are his skills?', 'How can I contact him?'];

  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var saveData = Boolean(navigator.connection && navigator.connection.saveData);

  function el(tag, cls, html) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (html) node.innerHTML = html;
    return node;
  }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return Math.floor(Math.random() * 16).toString(16); });
  }
  function session(key, value) {
    try {
      if (value === undefined) return sessionStorage.getItem(key);
      sessionStorage.setItem(key, value);
    } catch (e) { /* storage blocked: the chat just isn't remembered */ }
    return null;
  }

  // ---- Page elements ------------------------------------------------------
  var root = el('div');
  root.id = 'agent-bot';
  var hit = el('button', 'ab-hit');
  hit.type = 'button';
  hit.setAttribute('aria-label', 'Ask my AI agent about Prahlad');
  hit.setAttribute('aria-expanded', 'false');
  hit.setAttribute('aria-controls', 'agent-bot-panel');
  var say = el('div', 'ab-say', '<button type="button" class="ab-say-open">Hi! Ask me anything about Prahlad.<small>Hold and drag to move me.</small></button><button type="button" class="ab-say-x" aria-label="Close this message">×</button>');
  var holoBtn = el('button', 'ab-holo', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 4v7l-7 4-7-4V7z M5 7l7 4 7-4 M12 11v7 M8 22h8"/></svg>Hologram');
  holoBtn.type = 'button';
  holoBtn.setAttribute('aria-label', 'Play the hologram show');
  root.append(hit, holoBtn, say, el('span', 'ab-zz', 'z'), el('span', 'ab-zz', 'z'));

  var synth = window.speechSynthesis;
  var canSpeak = Boolean(synth && window.SpeechSynthesisUtterance);
  var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  var panel = el('section', 'ab-panel',
    '<header class="ab-head"><h2>Ask about Prahlad</h2>' +
    '<button type="button" class="ab-show" aria-label="Play the hologram show" title="Hologram show"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 4v7l-7 4-7-4V7z M5 7l7 4 7-4 M12 11v7 M8 22h8"/></svg></button>' +
    (canSpeak ? '<button type="button" class="ab-voice"></button>' : '') +
    '<button type="button" class="ab-new" aria-label="Start a new chat" title="New chat"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>' +
    '<a href="' + AGENT + '/" target="_blank" rel="noopener" aria-label="Open the full chat page" title="Open full page"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>' +
    '<button type="button" class="ab-close" aria-label="Close chat" title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
    '<div class="ab-log" role="log" tabindex="-1"></div>' +
    '<p class="ab-note" role="status"></p>' +
    '<form class="ab-form"><textarea rows="1" maxlength="' + MAX + '" placeholder="Type your question" aria-label="Your question"></textarea>' +
    (Recognition ? '<button type="button" class="ab-mic" aria-label="Ask by voice" title="Ask by voice" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M5.5 11a6.5 6.5 0 0 0 13 0 M12 17.5V21"/></svg></button>' : '') +
    '<button type="submit" aria-label="Send" disabled><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>');
  panel.id = 'agent-bot-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Chat with Prahlad\'s AI agent');
  var $ = function (q) { return panel.querySelector(q); };
  var log = $('.ab-log'), form = $('.ab-form'), box = $('textarea'), send = $('.ab-form [type=submit]');
  var note = $('.ab-note'), mic = $('.ab-mic'), voiceBtn = $('.ab-voice');
  document.body.append(root, panel);

  // ---- Markdown, only what the agent writes. Escaped first, so an answer
  // can never put HTML on the page. ------------------------------------------
  function inline(text) {
    var links = [];
    var keep = function (url, label) {
      links.push('<a href="' + url + '" target="_blank" rel="noopener">' + label + '</a>');
      return '\u0000' + (links.length - 1) + '\u0000';
    };
    return text
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, function (_, label, url) { return keep(url, label); })
      .replace(/https?:\/\/[^\s<|*]+[^\s<|*.,;:!?)]/g, function (url) { return keep(url, url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')); })
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]*\w/g, function (mail) { return keep('mailto:' + mail, mail); })
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=$|[\s).,;:!?])/g, '$1<em>$2</em>')
      .replace(/\u0000(\d+)\u0000/g, function (_, i) { return links[i]; });
  }
  function markdown(source) {
    var html = '', list = '', para = [], table = [];
    var flush = function () {
      if (para.length) html += '<p>' + para.map(inline).join('<br>') + '</p>';
      if (list) html += '</' + list + '>';
      if (table.length) {
        html += '<div class="ab-table"><table>' + table.map(function (row, i) {
          var tag = i ? 'td' : 'th';
          return '<tr>' + row.map(function (c) { return '<' + tag + '>' + inline(c.trim()) + '</' + tag + '>'; }).join('') + '</tr>';
        }).join('') + '</table></div>';
      }
      para = []; list = ''; table = [];
    };
    source.split('\n').forEach(function (line) {
      var item = line.match(/^(\s*)(?:([-*•])|(\d+)[.)])\s+(.*)$/);
      var heading = line.match(/^#{1,6}\s+(.*)$/);
      if (item) {
        var kind = item[2] ? 'ul' : 'ol', inner = item[1].length > 1;
        if (!list || (list !== kind && !inner)) { flush(); list = kind; html += '<' + kind + (item[3] ? ' start="' + item[3] + '"' : '') + '>'; }
        html += '<li' + (inner ? ' class="in" style="list-style:circle"' : '') + '>' + inline(item[4]) + '</li>';
      } else if (/^\s*\|.*\|\s*$/.test(line)) {
        if (!table.length) flush();
        if (!/^[\s|:-]+$/.test(line)) table.push(line.trim().replace(/^\||\|$/g, '').split('|'));
      } else if (heading) { flush(); html += '<p><strong>' + inline(heading[1].replace(/\*\*/g, '')) + '</strong></p>';
      } else if (!line.trim()) { if (!list) flush();
      } else if (/^\s*-{3,}\s*$/.test(line)) { flush();
      } else if (list && /^\s+/.test(line)) { html = html.replace(/<\/li>$/, '') + '<br>' + inline(line.trim()) + '</li>';
      } else { if (list || table.length) flush(); para.push(line.trim()); }
    });
    flush();
    return html;
  }

  // ---- Voice: reading answers aloud -------------------------------------------
  var VOICE = 'prahlad-agent-voice';
  var voiceOn = canSpeak, talking = false, danceAfter = false;
  try { if (localStorage.getItem(VOICE) === '0') voiceOn = false; } catch (e) { /* on each time */ }
  var queue = []; // kept here, or Chrome may drop an utterance before it ends

  /** What a person would say for this piece of an answer: no symbols or addresses. */
  function spoken(text) {
    return text
      .replace(/^[\s|:-]+$/gm, '')
      .replace(/^\s*\|(.*)\|\s*$/gm, function (_, row) { return row.replace(/\s*\|\s*/g, ', ') + '.'; })
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/(?:www\.)?([^\s/<|*)]+)[^\s<|*)]*/g, '$1')
      .replace(/^\s*(?:[-*•]|#{1,6}|\d+[.)])\s+/gm, '')
      .replace(/[*`#]/g, '')
      .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
      .replace(/\s*[→·|]\s*/g, ', ')
      .replace(/\s+/g, ' ').trim();
  }
  /** An Indian voice if the device has one, and a male one if it can be told. */
  function pickVoice(hindi) {
    var voices = synth.getVoices();
    var lang = function (v) { return v.lang.replace('_', '-').toLowerCase(); };
    var fits = function (code) { return voices.filter(function (v) { return lang(v).indexOf(code) === 0; }); };
    var list = hindi ? fits('hi') : fits('en-in');
    if (!list.length && !hindi) list = fits('en');
    return list.find(function (v) { return /\b(prabhat|ravi|rishi|madhur|hemant|male)\b/i.test(v.name); }) ||
      list.find(function (v) { return v.default; }) || list[0] || null;
  }
  function speak(text) {
    text = spoken(text);
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    // Chrome cuts off long utterances, so long sentences go in pieces.
    (text.match(/.{1,180}(?:\s|$)|\S{1,180}/g) || []).forEach(function (piece) {
      var hindi = /[\u0900-\u097F]/.test(piece);
      var u = new SpeechSynthesisUtterance(piece.trim());
      var voice = pickVoice(hindi);
      if (voice) u.voice = voice;
      u.lang = voice ? voice.lang.replace('_', '-') : hindi ? 'hi-IN' : 'en-IN';
      u.onstart = function () { if (queue.indexOf(u) >= 0) talking = true; };
      u.onend = u.onerror = function () {
        var at = queue.indexOf(u);
        if (at < 0) return; // stopped meanwhile
        queue.splice(0, at + 1);
        if (queue.length) return;
        talking = false;
        if (danceAfter) { danceAfter = false; happyUntil = performance.now() + 1500; trick('dance'); }
      };
      queue.push(u);
      synth.speak(u);
    });
  }
  /** The recorded hello, once per visit, when the chat is first opened. */
  var hello = null;
  function sayHello() {
    if (!voiceOn || saveData || chat.messages.length || session('prahlad-agent-hello')) return;
    session('prahlad-agent-hello', '1');
    var mine = (hello = new Audio(BASE + 'voice/hello.mp3' + VERSION));
    mine.onplaying = function () { if (hello === mine) talking = true; };
    mine.onended = mine.onerror = function () { if (hello === mine) { hello = null; talking = false; } };
    mine.play().catch(mine.onerror); // blocked or offline: the same words are in the chat
  }
  function hush() {
    talking = danceAfter = false;
    if (hello) { hello.pause(); hello = null; }
    queue = [];
    if (canSpeak) synth.cancel();
  }
  /** iPhones only speak once speech has been started by a tap, so a silent one goes first. */
  var unlocked = false;
  function unlockVoice() {
    if (unlocked || !voiceOn) return;
    unlocked = true;
    var u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth.speak(u);
  }
  /** Reads an answer sentence by sentence while it is still being written. */
  function reader() {
    var done = 0;
    return function (answer, last) {
      if (!voiceOn || !open || document.hidden) { done = answer.length; return; } // back midway: carry on from there
      var ends = /[.!?:](?=\s)|।|\n/g, end;
      ends.lastIndex = done;
      while ((end = ends.exec(answer))) {
        var piece = answer.slice(done, ends.lastIndex);
        if (end[0] !== '\n' && (piece.length < 40 || /\b(?:Pvt|Ltd|Dr|Mr|Ms|vs|etc|e\.g|i\.e|[A-Z])\.$/.test(piece))) continue;
        done = ends.lastIndex;
        speak(piece);
      }
      if (last) { speak(answer.slice(done)); done = answer.length; }
    };
  }
  function showVoice() {
    if (!voiceBtn) return;
    voiceBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z ' + (voiceOn ? 'M15.5 9a4.2 4.2 0 0 1 0 6 M18.2 6.5a7.8 7.8 0 0 1 0 11' : 'M16 9.5l5 5 M21 9.5l-5 5') + '"/></svg>';
    voiceBtn.setAttribute('aria-label', voiceOn ? 'Turn voice off' : 'Turn voice on');
    voiceBtn.title = voiceOn ? 'Voice on' : 'Voice off';
  }
  if (canSpeak) {
    synth.getVoices(); // starts loading the list, which arrives later
    showVoice();
    voiceBtn.onclick = function () {
      voiceOn = !voiceOn;
      try { localStorage.setItem(VOICE, voiceOn ? '1' : '0'); } catch (e) { /* not remembered */ }
      if (voiceOn) unlockVoice(); else hush();
      showVoice();
    };
    // Speech would otherwise go on after the visitor has left the page.
    addEventListener('pagehide', hush);
    document.addEventListener('visibilitychange', function () { if (document.hidden) { hush(); stopListening(); } });
  }

  // ---- Voice: asking by microphone ----------------------------------------------
  var ear = null; // the recognition that is running
  var MIC_PROBLEMS = {
    'not-allowed': 'The microphone is blocked. Allow it in your browser\'s site settings, then try again.',
    'service-not-allowed': 'Voice input is turned off in this browser. Type your question instead.',
    'audio-capture': 'No microphone was found. Type your question instead.',
    'no-speech': 'I didn\'t hear anything. Tap the mic and try again.',
    'network': 'Voice input is not available right now. Type your question instead.',
  };
  function listening(on) {
    mic.classList.toggle('on', on);
    mic.setAttribute('aria-pressed', String(on));
    mic.setAttribute('aria-label', on ? 'Stop and send' : 'Ask by voice');
    mic.title = on ? 'Stop and send' : 'Ask by voice';
  }
  /** Drops the recording; whatever is in the box stays there. */
  function stopListening() {
    if (!ear) return;
    var over = ear;
    ear = null;
    listening(false);
    note.textContent = '';
    over.abort();
  }
  function listen() {
    if (ear) { ear.stop(); return; } // a second tap sends what was said so far
    if (busy) return;
    hush();
    unlockVoice();
    var mine = new Recognition(), typed = box.value.trim(), heard = '', problem = '';
    mine.lang = /^hi/i.test(navigator.language) ? 'hi-IN' : 'en-IN';
    mine.interimResults = true;
    mine.onresult = function (e) {
      if (ear !== mine) return;
      heard = Array.prototype.map.call(e.results, function (r) { return r[0].transcript.trim(); }).join(' ').trim();
      box.value = (typed ? typed + ' ' : '') + heard;
      box.value = box.value.slice(0, MAX);
      grow();
      box.scrollTop = box.scrollHeight;
    };
    mine.onerror = function (e) { problem = MIC_PROBLEMS[e.error] || MIC_PROBLEMS.network; };
    mine.onend = function () {
      if (ear !== mine) return;
      ear = null;
      listening(false);
      note.textContent = heard ? '' : problem || MIC_PROBLEMS['no-speech'];
      if (heard) form.requestSubmit();
    };
    ear = mine;
    listening(true);
    note.textContent = 'Listening. Ask your question.';
    try { mine.start(); } catch (e) { stopListening(); note.textContent = MIC_PROBLEMS.network; }
  }
  if (mic) mic.onclick = listen;

  // ---- Chat -----------------------------------------------------------------
  var chat = { id: uuid(), messages: [] };
  try { chat = JSON.parse(session(STORE)) || chat; } catch (e) { /* start fresh */ }
  var busy = null; // AbortController while an answer is being written
  var mood = 'idle', happyUntil = 0;

  var toEnd = function () { log.scrollTop = log.scrollHeight; };
  function add(role, text) {
    var node = el('div', role === 'user' ? 'ab-me' : 'ab-bot');
    if (role === 'user') node.textContent = text; else node.innerHTML = markdown(text);
    log.append(node);
    return node;
  }
  function draw() {
    log.textContent = '';
    if (!chat.messages.length) {
      add('assistant', "Hi! I'm Prahlad's AI agent. Ask me about his work, projects or skills, in English, Hindi or Hinglish." + (Recognition ? ' Type, or tap the mic and talk to me.' : ''));
      var chips = el('div', 'ab-chips');
      CHIPS.forEach(function (q) {
        var chip = el('button');
        chip.type = 'button';
        chip.textContent = q;
        chip.onclick = function () { ask(q); };
        chips.append(chip);
      });
      log.append(chips);
    }
    chat.messages.forEach(function (m) { add(m.role, m.text); });
    toEnd();
  }
  function sendState() { send.disabled = Boolean(busy) || !box.value.trim(); if (mic) mic.disabled = Boolean(busy); }

  async function ask(question) {
    question = question.trim();
    if (!question || busy) return;
    stopListening();
    hush();
    unlockVoice();
    note.textContent = '';
    if (!chat.messages.length) log.textContent = '';
    var old = log.querySelector('.ab-failed');
    if (old) old.remove();
    chat.messages.push({ role: 'user', text: question });
    add('user', question);
    var node = el('div', 'ab-bot', '<div class="ab-wait" role="status" aria-label="Writing an answer"><i></i><i></i><i></i></div>');
    log.append(node);
    toEnd();
    var mine = (busy = new AbortController());
    var current = chat, answer = '', problem = '', read = reader();
    mood = 'thinking';
    sendState();

    try {
      var res = await fetch(AGENT + '/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: question, conversationId: chat.id }),
        signal: mine.signal,
      });
      if (res.status === 429) throw new Error('Too many questions in a short time. Wait a minute, then try again.');
      if (!res.ok || !res.body) throw new Error('The agent is not answering right now. Try again in a moment.');
      var body = res.body.getReader(), decoder = new TextDecoder(), buffer = '';
      for (;;) {
        var part = await body.read();
        if (part.done) break;
        buffer += decoder.decode(part.value, { stream: true });
        var events = buffer.split('\n\n');
        buffer = events.pop();
        events.forEach(function (event) {
          var data = event.match(/^event: token\ndata: (.*)$/m);
          if (data) answer += JSON.parse(data[1]);
        });
        if (answer) {
          mood = 'talking';
          var atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
          node.innerHTML = markdown(answer);
          if (atEnd) toEnd();
          read(answer);
        }
      }
      if (!answer) problem = 'No answer came back. Try again.';
    } catch (err) {
      if (mine.signal.aborted) return; // a new chat was started
      problem = err instanceof TypeError ? 'The connection was lost. Check your internet and try again.' : err.message;
    }

    busy = null;
    mood = 'idle';
    if (answer) {
      current.messages.push({ role: 'assistant', text: answer });
      read(answer, true);
      if (queue.length) danceAfter = true; // once it has finished talking
      else { happyUntil = performance.now() + 1500; trick('dance'); }
    }
    if (problem) {
      trick('shake');
      if (!answer) { node.remove(); current.messages.pop(); }
      var failed = el('div', 'ab-bot ab-failed');
      failed.setAttribute('role', 'alert');
      var text = el('p');
      text.textContent = problem;
      var again = el('button', 'ab-retry');
      again.type = 'button';
      again.textContent = 'Try again';
      again.onclick = function () { failed.remove(); log.querySelectorAll('.ab-me').forEach(function (m, i, all) { if (i === all.length - 1 && !answer) m.remove(); }); ask(question); };
      failed.append(text, again);
      log.append(failed);
      toEnd();
    }
    session(STORE, JSON.stringify({ id: current.id, messages: current.messages.slice(-40) }));
    sendState();
  }

  function newChat() {
    if (busy) busy.abort();
    stopListening();
    hush();
    note.textContent = '';
    busy = null;
    mood = 'idle';
    chat = { id: uuid(), messages: [] };
    session(STORE, JSON.stringify(chat));
    draw();
    sendState();
    box.focus();
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy || !box.value.trim()) return;
    var question = box.value;
    box.value = '';
    grow();
    ask(question);
  });
  function grow() {
    box.style.height = '38px';
    box.style.height = Math.min(box.scrollHeight, 118) + 'px';
    sendState();
  }
  box.addEventListener('input', function () { stopListening(); grow(); }); // typing takes over from the mic
  box.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  // The page has its own keyboard shortcuts; typing here must not trigger them.
  panel.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Escape') toggle(false);
  });
  $('.ab-close').onclick = function () { toggle(false); };
  $('.ab-new').onclick = newChat;
  $('.ab-show').onclick = startShow;
  holoBtn.onclick = startShow;

  // ---- Opening, and where the drone flies -----------------------------------
  var open = false;
  var pos = { x: 0, y: 0, vx: 0, vy: 0 };

  /** On a phone the chat fills the space above the on-screen keyboard. */
  function fitPanel() {
    var view = window.visualViewport;
    if (!view || innerWidth > 720) { panel.style.top = panel.style.height = panel.style.bottom = ''; return; }
    panel.style.top = view.offsetTop + root.offsetHeight + 2 + 'px';
    panel.style.bottom = 'auto';
    panel.style.height = view.height - root.offsetHeight - 14 + 'px';
  }
  /** Where the drone may rest: beside the sidebar and below the top bar. */
  function area() {
    var side = innerWidth > 900 && document.querySelector('aside');
    var left = (side ? Math.max(0, side.getBoundingClientRect().right) : 0) + 2;
    return {
      left: left,
      top: 54,
      right: Math.max(left, document.documentElement.clientWidth - root.offsetWidth - (innerWidth <= 720 ? 2 : 6)),
      bottom: Math.max(54, innerHeight - root.offsetHeight - 40),
    };
  }
  function target() {
    var w = root.offsetWidth, h = root.offsetHeight, small = innerWidth <= 720;
    if (show) return { x: innerWidth / 2 - w / 2, y: small ? 6 : 4 };
    if (held) return { x: held.x - held.dx, y: held.y - held.dy };
    if (!open) {
      var a = area();
      // `spot` is a share of the free space, so it fits any window size.
      return spot ? { x: a.left + (a.right - a.left) * spot.x, y: a.top + (a.bottom - a.top) * spot.y } : { x: a.right, y: a.bottom };
    }
    // Hovers just over the top edge of the chat window. offsetTop/Left ignore
    // the opening animation, so the drone heads for the final place at once.
    return { x: panel.offsetLeft + panel.offsetWidth / 2 - w / 2, y: panel.offsetTop - h + (small ? 14 : 26) };
  }
  function toggle(on) {
    if (on === open) return;
    open = on;
    hideSay();
    if (on) fitPanel();
    root.classList.toggle('open', on);
    panel.classList.toggle('show', on);
    hit.setAttribute('aria-expanded', String(on));
    hit.setAttribute('aria-label', on ? 'Close the chat' : 'Ask my AI agent about Prahlad');
    if (on) {
      if (!log.childNodes.length) draw();
      toEnd();
      happyUntil = performance.now() + 1200;
      sayHello();
      // Focusing opens the keyboard on touch screens, so leave that to a tap.
      if (matchMedia('(hover: hover)').matches) box.focus({ preventScroll: true }); else log.focus({ preventScroll: true });
    } else {
      stopListening();
      hush();
      hit.focus({ preventScroll: true });
    }
    if (!bot) place();
  }
  hit.addEventListener('click', function (e) {
    if (justDragged) { e.preventDefault(); return; }
    if (show) { endShow(); return; }
    if (performance.now() < offerUntil) { startShow(); return; }
    toggle(!open);
  });

  // ---- Hold and move ----------------------------------------------------------
  var SPOT = 'prahlad-agent-spot';
  var spot = null, held = null, press = null, justDragged = false, turns = 0, dizzyUntil = 0;
  try { spot = JSON.parse(localStorage.getItem(SPOT)); } catch (e) { /* default corner */ }
  if (spot && !(spot.x >= 0 && spot.x <= 1 && spot.y >= 0 && spot.y <= 1)) spot = null;

  /** Remembers a place on the page (top left corner of the drone, in px). */
  function settle(x, y) {
    var a = area();
    var share = function (value, from, to) { return Math.max(0, Math.min(1, (value - from) / Math.max(1, to - from))); };
    spot = { x: share(x, a.left, a.right), y: share(y, a.top, a.bottom) };
    try { localStorage.setItem(SPOT, JSON.stringify(spot)); } catch (e) { /* not remembered */ }
    sides();
  }
  /** Which side the bubble opens to, and whether "back to top" must step aside. */
  function sides() {
    var x = spot ? spot.x : 1, y = spot ? spot.y : 1;
    root.classList.toggle('at-left', x < 0.45);
    root.classList.toggle('at-top', y < 0.2);
    document.body.classList.toggle('agent-bot-corner', x > 0.7 && y > 0.75);
  }
  sides();

  hit.addEventListener('pointerdown', function (e) {
    if (e.button || show) return;
    justDragged = false;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY };
    hit.setPointerCapture(e.pointerId);
    active();
  });
  hit.addEventListener('pointermove', function (e) {
    if (!press || e.pointerId !== press.id) return;
    if (!held) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 7) return; // still a click
      held = { dx: press.x - pos.x, dy: press.y - pos.y, dir: 0, lastX: e.clientX };
      turns = 0;
      hideSay();
      root.classList.add('held');
    }
    held.x = e.clientX;
    held.y = e.clientY;
    // Shaking it from side to side makes it dizzy.
    var step = e.clientX - held.lastX;
    if (Math.abs(step) > 14) {
      if (held.dir && Math.sign(step) !== held.dir) turns += 1;
      held.dir = Math.sign(step);
      held.lastX = e.clientX;
    }
    active();
    if (!bot) place();
  });
  function drop() {
    press = null;
    if (!held) return;
    held = null;
    justDragged = true;
    setTimeout(function () { justDragged = false; }, 60); // the click that follows a drag
    root.classList.remove('held');
    // Lands a little further along if it was thrown. With the chat open it
    // just returns to the chat window.
    if (!open) settle(pos.x + pos.vx * 0.13, pos.y + pos.vy * 0.13);
    if (turns >= 5) dizzyUntil = performance.now() + 2600;
    else trick('hop');
    if (!bot) place();
  }
  hit.addEventListener('pointerup', drop);
  hit.addEventListener('pointercancel', drop);
  hit.addEventListener('keydown', function (e) {
    var step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step || open) return;
    e.preventDefault();
    var at = target();
    settle(at.x + step[0] * 50, at.y + step[1] * 50);
    if (!bot) place();
  });

  // ---- Little shows ------------------------------------------------------------
  var SHOWS = ['roll', 'spin', 'loop', 'dance', 'wave', 'scan', 'eight'];
  var nextShow = 0, eight = 0, lastShow = '', lastActive = performance.now(), asleep = false;
  var SLEEP_AFTER = 50000;

  function trick(name) {
    if (!bot || show) return;
    if (name === 'scan') offerShow();
    if (name === 'eight') { eight = 0.0001; return; }
    bot.play(name);
  }
  /** Any sign of life on the page; also wakes it up. */
  function active() {
    lastActive = performance.now();
    if (asleep) {
      asleep = false;
      root.classList.remove('asleep');
      trick('hop');
      nextShow = lastActive + 9000;
    }
  }
  ['pointermove', 'pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(function (type) {
    addEventListener(type, active, { passive: true, capture: true });
  });
  function direct(now) {
    if (open || held || busy || show || talking) { nextShow = Math.max(nextShow, now + 6000); return; }
    if (!asleep && now - lastActive > SLEEP_AFTER) {
      asleep = true;
      root.classList.add('asleep');
      hideSay();
    }
    if (asleep || say.classList.contains('show')) return;
    if (!nextShow) nextShow = now + 7000;
    if (now > nextShow) {
      var left = SHOWS.filter(function (s) { return s !== lastShow; });
      lastShow = lastShow ? left[Math.floor(Math.random() * left.length)] : 'scan'; // the glow comes first
      trick(lastShow);
      nextShow = now + 11000 + Math.random() * 8000;
    }
  }

  var sayTimer;
  function hideSay() { clearTimeout(sayTimer); say.classList.remove('show'); session('prahlad-agent-hi', '1'); }
  function greet() {
    if (open || session('prahlad-agent-hi')) return;
    say.classList.add('show');
    happyUntil = performance.now() + 2200;
    sayTimer = setTimeout(hideSay, 11000);
  }
  say.querySelector('.ab-say-open').onclick = function () {
    if (performance.now() < offerUntil) startShow(); else toggle(true);
  };
  say.querySelector('.ab-say-x').onclick = hideSay;

  /** Without the 3D model the picture simply sits in place. */
  function place() {
    var to = target();
    pos.x = to.x; pos.y = to.y; pos.vx = pos.vy = 0;
    root.style.transform = 'translate(' + to.x + 'px,' + to.y + 'px)';
  }
  addEventListener('resize', function () { if (open) fitPanel(); if (!bot) place(); });
  if (window.visualViewport) {
    ['resize', 'scroll'].forEach(function (type) {
      visualViewport.addEventListener(type, function () { if (open) { fitPanel(); if (!bot) place(); } });
    });
  }

  // ---- Hologram show ------------------------------------------------------------
  // Starts from the Hologram button under the drone or in the chat header. While
  // its camera glows the drone also offers it, and a click then says yes.
  var show = null, offerUntil = 0;

  function offerShow() {
    if (open || session('prahlad-agent-show')) return;
    offerUntil = performance.now() + 7500;
    sayText('Click me now for a hologram show.');
    setTimeout(function () { if (!show) say.classList.remove('show'); }, 7500);
  }
  function sayText(text) {
    say.querySelector('.ab-say-open').textContent = text;
    say.classList.add('show');
  }
  /** Projects come from the page's own list, so new ones appear here too. */
  function showProjects() {
    var icons = { 'GathaLok': 'gathalok-apk', 'Tabkit': 'tabkit', 'Dabba Mail': 'dabba-mail', 'Random Person Picker': 'randompick', 'GitHub Personality Analyzer': 'github-analyzer' };
    var first = ['Bareilly 3D', 'Ansuljhi', 'GathaLok', 'Tabkit', 'Dabba Mail', 'Chor Police Live', 'GitHub Personality Analyzer', 'Random Person Picker', 'Codebase Detective', 'School ERP'];
    var all = typeof PROJECTS === 'undefined' ? [] : PROJECTS;
    var plain = function (html) { return el('i', '', html).textContent; };
    return first.map(function (name) { return all.find(function (p) { return p.name === name; }); }).filter(Boolean)
      .slice(0, innerWidth < 720 ? 5 : 9).map(function (p) {
        var link = p.links.find(function (l) { return l.icon === 'demo'; }) || p.links[0];
        var icon = icons[p.name] && icons[p.name] !== 'tabkit' ? '/store/' + icons[p.name] + '.webp' : null;
        return { name: p.name, line: plain(p.tagline).split(' · ')[0], icon: icon, url: link && link.url };
      });
  }

  /** Remembered between visits. */
  function muted(value) {
    try {
      if (value === undefined) return localStorage.getItem('prahlad-agent-mute') === '1';
      localStorage.setItem('prahlad-agent-mute', value ? '1' : '0');
    } catch (e) { /* storage blocked: sound is simply on each time */ }
    return Boolean(value);
  }
  /** Phones only allow sound that is switched on during the tap itself, so this runs before anything loads. */
  function openAudio() {
    try {
      var Audio = window.AudioContext || window.webkitAudioContext;
      var audio = Audio ? new Audio() : null;
      if (audio) audio.resume().catch(function () {});
      return audio;
    } catch (e) { return null; }
  }
  /** The show's recorded lines. `say` waits for its clip, so a slow download never cuts into the next scene. */
  function narrator(audio, quiet) {
    var on = Boolean(audio && !saveData);
    try { if (localStorage.getItem(VOICE) === '0') on = false; } catch (e) { /* on each time */ }
    if (!on) return { say: function () {}, mute: function () {}, stop: function () {} };
    var level = audio.createGain(), clips = {}, playing = null, turn = 0;
    level.gain.value = quiet ? 0 : 1;
    level.connect(audio.destination);
    ['face', 'number', 'globe'].forEach(function (name) {
      clips[name] = fetch(BASE + 'voice/' + name + '.mp3' + VERSION)
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then(function (data) { return audio.decodeAudioData(data); })
        .catch(function () { return null; }); // the caption says it anyway
    });
    function stop() { turn += 1; if (playing) { playing.stop(); playing = null; } }
    return {
      say: function (name) {
        stop();
        var mine = turn, asked = audio.currentTime;
        clips[name].then(function (clip) {
          if (!clip || mine !== turn || audio.state === 'closed' || audio.currentTime - asked > 1) return;
          playing = audio.createBufferSource();
          playing.buffer = clip;
          playing.connect(level);
          playing.start(Math.max(audio.currentTime, asked + 0.7)); // once the caption is in
        });
      },
      mute: function (value) { level.gain.setTargetAtTime(value ? 0 : 1, audio.currentTime, 0.04); },
      stop: stop,
    };
  }
  function closeAudio(over, wait) {
    over.voice.stop();
    document.removeEventListener('visibilitychange', over.hush);
    if (over.audio) setTimeout(function () { over.audio.close().catch(function () {}); }, wait);
  }

  async function startShow() {
    if (show) return;
    var audio = openAudio(), quiet = muted();
    if (open) toggle(false);
    offerUntil = 0;
    hideSay();
    session('prahlad-agent-show', '1');
    var stage = el('div', 'ab-stage', '<canvas></canvas><div class="ab-lines"></div><p class="ab-caption" aria-live="polite"></p>' +
      '<button type="button" class="ab-stage-x">Close</button>' +
      (audio ? '<button type="button" class="ab-stage-x ab-sound"></button>' : ''));
    stage.setAttribute('role', 'dialog');
    stage.setAttribute('aria-label', 'Hologram show');
    document.body.append(stage);
    root.classList.add('showing');
    show = { stage: stage, holo: null, at: performance.now(), audio: audio, voice: narrator(audio, quiet) };
    // Another tab or app in front: the picture stops, so the sound must too.
    show.hush = function () {
      if (!audio || audio.state === 'closed') return;
      (document.hidden ? audio.suspend() : audio.resume()).catch(function () {});
    };
    document.addEventListener('visibilitychange', show.hush);
    var mine = show, soundBtn = stage.querySelector('.ab-sound');
    var label = function () { soundBtn.textContent = quiet ? 'Sound off' : 'Sound on'; };
    if (soundBtn) {
      label();
      soundBtn.onclick = function () {
        quiet = muted(!quiet);
        label();
        audio.resume().catch(function () {});
        mine.voice.mute(quiet);
        if (mine.holo) mine.holo.mute(quiet);
      };
    }
    if (!bot) place();
    var caption = stage.querySelector('.ab-caption');
    var words = {
      face: ['Prahlad Singh', 'Full-Stack Developer'],
      number: ['Projects shipped', 'Web, mobile, desktop and command line'],
      globe: ['Built in Gurgaon, India', 'Pick a project to open it'],
    };
    var tell = function (name) {
      mine.voice.say(name);
      caption.classList.remove('in');
      setTimeout(function () { caption.innerHTML = '<b>' + words[name][0] + '</b>' + words[name][1]; caption.classList.add('in'); }, 500);
    };
    requestAnimationFrame(function () { stage.classList.add('in'); });
    stage.querySelector('button').onclick = endShow;
    stage.querySelector('button').focus({ preventScroll: true });
    // On the window, so Escape also works after a click on the picture; the
    // page's own shortcuts stay quiet meanwhile.
    show.keys = function (e) { if (e.key === 'Escape') endShow(); e.stopPropagation(); };
    addEventListener('keydown', show.keys, true);
    try {
      var lib = await import(BASE + 'hologram.js' + VERSION);
      var canvas = stage.querySelector('canvas');
      var holo = await lib.createHologram(canvas, {
        lens: function () {
          var p = bot ? bot.lensPosition() : { x: 0.5, y: 0.6 }, w = root.offsetWidth;
          return { x: pos.x + p.x * w, y: pos.y + root.offsetHeight / 2 + (p.y - 0.5) * w };
        },
        photo: '/Prahlad.jpg',
        projects: showProjects(),
        land: window.WORLD_LAND || { rows: ['0'], top: 90, bottom: -90 },
        count: { text: '20+' },
        onScene: tell,
        audio: audio,
        muted: quiet,
      });
      if (!show || show.stage !== stage) { holo.dispose(); return; }
      show.holo = holo;
      holo.mute(quiet); // it may have been switched while loading
      tell('face');
      canvas.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') holo.point(e.clientX, e.clientY); });
      canvas.addEventListener('pointerleave', holo.leave);
      canvas.addEventListener('click', function (e) { var p = holo.picked(e.clientX, e.clientY); if (p && p.url) window.open(p.url, '_blank', 'noopener'); });
      show.resize = holo.resize;
      addEventListener('resize', show.resize);
      var before = performance.now();
      (function loop(now) {
        var alive = holo.frame(Math.min(((now || before) - before) / 1000, 0.05));
        before = now || before;
        if (alive) { mine.raf = requestAnimationFrame(loop); return; }
        removeEventListener('resize', mine.resize);
        holo.dispose();
        stage.remove();
        closeAudio(mine, 400);
      })(before);
    } catch (err) {
      endShow();
      sayText('Your browser could not show the hologram. Turn on hardware acceleration, or try another browser.');
      setTimeout(hideSay, 9000);
    }
  }
  function endShow() {
    if (!show) return;
    var over = show;
    show = null;
    removeEventListener('keydown', over.keys, true);
    root.classList.remove('showing');
    over.stage.classList.remove('in');
    over.voice.stop();
    if (over.holo) over.holo.close(); else { setTimeout(function () { over.stage.remove(); }, 500); closeAudio(over, 0); }
    hit.focus({ preventScroll: true });
    happyUntil = performance.now() + 1800;
    if (!bot) place();
  }

  // ---- 3D ---------------------------------------------------------------------
  var slow = 0, frames = 0; // to notice devices that can't keep up
  var bot = null, raf = 0, last = 0, clock = 0, size = 0;
  var lastWave = 0;
  var pointer = null, look = { x: -0.4, y: 0.05 }, scrollSpeed = 0, lastScroll = scrollY;
  addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') pointer = { x: e.clientX, y: e.clientY, at: performance.now() }; }, { passive: true });
  hit.addEventListener('pointerenter', function () {
    happyUntil = performance.now() + 1600;
    if (!open && !held && performance.now() - lastWave > 6000) { lastWave = performance.now(); trick('wave'); }
  });

  function accent() { return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff8f7a'; }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    // Under about 15 frames a second for a few seconds: use the still picture.
    slow += (now - last > 65 ? 1 : -1);
    if (slow < 0 || show) slow = 0; // the show is heavier; don't judge by it
    if (++frames > 60 && slow > 45) { showPicture(); return; }
    var dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    clock += dt;

    direct(now);

    // Spring towards the target; the speed it reaches is what tilts it.
    var to = target();
    if (!open && !held && !asleep && !show) { to.x += Math.sin(clock * 0.5) * 5 - 5; to.y += Math.sin(clock * 0.37 + 1) * 4 - 4; }
    if (eight) {
      // A lazy figure of eight, always towards the middle of the page.
      eight += dt / 5;
      if (eight >= 1 || open || held) eight = 0;
      else {
        var size8 = Math.min(150, innerWidth * 0.18), turn = eight * Math.PI * 2, grow = Math.sin(eight * Math.PI);
        to.x += (to.x > innerWidth / 2 ? -1 : 1) * size8 * grow * (1 - Math.cos(turn)) * 0.6;
        to.y += (to.y > innerHeight / 2 ? -1 : 1) * size8 * 0.55 * grow * Math.abs(Math.sin(turn * 1.5));
      }
    }
    // Held, it follows the hand closely; free, it glides.
    var pull = held ? 170 : 34, drag = held ? 19 : 8.6;
    var steps = 2, h = dt / steps;
    for (var i = 0; i < steps; i++) {
      pos.vx += ((to.x - pos.x) * pull - pos.vx * drag) * h;
      pos.vy += ((to.y - pos.y) * pull - pos.vy * drag) * h;
      pos.x += pos.vx * h;
      pos.y += pos.vy * h;
    }
    // Scrolling the page pushes a little air at it.
    var speed = dt ? (scrollY - lastScroll) / dt : 0;
    lastScroll = scrollY;
    scrollSpeed += (Math.max(-2500, Math.min(2500, speed)) - scrollSpeed) * Math.min(1, dt * 8);
    root.style.transform = 'translate(' + pos.x.toFixed(2) + 'px,' + (pos.y - (open || held ? 0 : scrollSpeed * 0.006)).toFixed(2) + 'px)';

    if (show) {
      look.x = 0;
      look.y = 0.75;
    } else if (pointer && now - pointer.at < 6000) {
      look.x = Math.max(-1, Math.min(1, (pointer.x - pos.x - root.offsetWidth / 2) / 420));
      look.y = Math.max(-0.7, Math.min(0.9, (pointer.y - pos.y - root.offsetHeight / 2) / 380));
    } else {
      look.x = (open ? 0 : -0.4) + Math.sin(clock * 0.45) * 0.3;
      look.y = (open ? 0.5 : 0.05) + Math.sin(clock * 0.31) * 0.12;
    }
    if (size !== root.offsetWidth) { size = root.offsetWidth; bot.resize(size, size); }
    bot.frame(clock, dt, {
      lookX: look.x, lookY: look.y, vx: pos.vx, vy: pos.vy + scrollSpeed * 0.12,
      mood: show ? 'project' : held ? 'grabbed' : now < dizzyUntil ? 'dizzy' : asleep ? 'sleep' : talking ? 'talking' : mood === 'idle' && now < happyUntil ? 'happy' : mood,
    });
  }
  function run() { last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); }

  function showPicture() {
    bot = null;
    cancelAnimationFrame(raf);
    var old = root.querySelector('canvas');
    if (old) old.remove();
    var img = new Image();
    img.src = BASE + 'bot.webp' + VERSION;
    img.alt = '';
    root.prepend(img);
    place();
    root.classList.add('on');
    setTimeout(greet, 2500);
  }

  async function start3D() {
    var canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    try {
      var lib = await import(BASE + 'bot-3d.js' + VERSION);
      size = root.offsetWidth;
      var made = lib.createBot(canvas, { accent: accent(), width: size, height: size });
      root.prepend(canvas);
      bot = made;
    } catch (err) { showPicture(); return; }
    canvas.addEventListener('webglcontextlost', showPicture);
    // Flies in from beyond the right edge.
    var to = target();
    pos = { x: open ? to.x : innerWidth + 60, y: open ? to.y : to.y - 190, vx: 0, vy: 0 };
    root.classList.add('on');
    run();
    document.addEventListener('visibilitychange', function () { if (!bot) return; if (document.hidden) cancelAnimationFrame(raf); else run(); });
    new MutationObserver(function () { if (bot) { bot.setAccent(accent()); trick('spin'); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    setTimeout(greet, 3000);
  }

  function start() {
    if (still || saveData) showPicture();
    else (window.requestIdleCallback || setTimeout)(start3D, { timeout: 2500 });
  }
  window.prahladBot = { trick: trick, show: startShow, sleep: function () { lastActive = -SLEEP_AFTER; } }; // handy for testing
  if (document.readyState === 'complete') start(); else addEventListener('load', start);
})();
