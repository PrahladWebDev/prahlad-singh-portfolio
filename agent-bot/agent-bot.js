/**
 * Floating 3D assistant for the portfolio.
 *
 * This file is small and loads with the page. The 3D model (bot-3d.js) is
 * fetched only after the page has finished loading. Visitors who prefer
 * reduced motion, save data or have no WebGL get a still picture of the
 * same drone; the chat works either way.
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
  var say = el('div', 'ab-say', '<button type="button" class="ab-say-open">Hi! Ask me anything about Prahlad.</button><button type="button" class="ab-say-x" aria-label="Close this message">×</button>');
  root.append(hit, say);

  var panel = el('section', 'ab-panel',
    '<header class="ab-head"><h2>Ask about Prahlad</h2>' +
    '<button type="button" class="ab-new" aria-label="Start a new chat" title="New chat"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>' +
    '<a href="' + AGENT + '/" target="_blank" rel="noopener" aria-label="Open the full chat page" title="Open full page"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>' +
    '<button type="button" class="ab-close" aria-label="Close chat" title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
    '<div class="ab-log" role="log" tabindex="-1"></div>' +
    '<form class="ab-form"><textarea rows="1" maxlength="' + MAX + '" placeholder="Type your question" aria-label="Your question"></textarea>' +
    '<button type="submit" aria-label="Send" disabled><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>');
  panel.id = 'agent-bot-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Chat with Prahlad\'s AI agent');
  var $ = function (q) { return panel.querySelector(q); };
  var log = $('.ab-log'), form = $('.ab-form'), box = $('textarea'), send = $('.ab-form button');
  document.body.append(root, panel);
  document.body.classList.add('has-agent-bot');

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
      add('assistant', "Hi! I'm Prahlad's AI agent. Ask me about his work, projects or skills, in English, Hindi or Hinglish.");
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
  function sendState() { send.disabled = Boolean(busy) || !box.value.trim(); }

  async function ask(question) {
    question = question.trim();
    if (!question || busy) return;
    if (!chat.messages.length) log.textContent = '';
    var old = log.querySelector('.ab-failed');
    if (old) old.remove();
    chat.messages.push({ role: 'user', text: question });
    add('user', question);
    var node = el('div', 'ab-bot', '<div class="ab-wait" role="status" aria-label="Writing an answer"><i></i><i></i><i></i></div>');
    log.append(node);
    toEnd();
    var mine = (busy = new AbortController());
    var current = chat, answer = '', problem = '';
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
      var reader = res.body.getReader(), decoder = new TextDecoder(), buffer = '';
      for (;;) {
        var part = await reader.read();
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
      happyUntil = performance.now() + 1500;
    }
    if (problem) {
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
  box.addEventListener('input', grow);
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
  function target() {
    var w = root.offsetWidth, h = root.offsetHeight, small = innerWidth <= 720;
    if (!open) return { x: document.documentElement.clientWidth - w - (small ? 2 : 6), y: innerHeight - h - 12 };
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
      // Focusing opens the keyboard on touch screens, so leave that to a tap.
      if (matchMedia('(hover: hover)').matches) box.focus({ preventScroll: true }); else log.focus({ preventScroll: true });
    } else hit.focus({ preventScroll: true });
    if (!bot) place();
  }
  hit.addEventListener('click', function () { toggle(!open); });

  var sayTimer;
  function hideSay() { clearTimeout(sayTimer); say.classList.remove('show'); session('prahlad-agent-hi', '1'); }
  function greet() {
    if (open || session('prahlad-agent-hi')) return;
    say.classList.add('show');
    happyUntil = performance.now() + 2200;
    sayTimer = setTimeout(hideSay, 11000);
  }
  say.querySelector('.ab-say-open').onclick = function () { toggle(true); };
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

  // ---- 3D ---------------------------------------------------------------------
  var slow = 0, frames = 0; // to notice devices that can't keep up
  var bot = null, raf = 0, last = 0, clock = 0, size = 0;
  var pointer = null, look = { x: -0.4, y: 0.05 }, scrollSpeed = 0, lastScroll = scrollY;
  addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') pointer = { x: e.clientX, y: e.clientY, at: performance.now() }; }, { passive: true });
  hit.addEventListener('pointerenter', function () { happyUntil = performance.now() + 1600; });

  function accent() { return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff8f7a'; }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    // Under about 15 frames a second for a few seconds: use the still picture.
    slow += (now - last > 65 ? 1 : -1);
    if (slow < 0) slow = 0;
    if (++frames > 60 && slow > 45) { showPicture(); return; }
    var dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    clock += dt;

    // Spring towards the target; the speed it reaches is what tilts it.
    var to = target();
    if (!open) { to.x += Math.sin(clock * 0.5) * 5 - 5; to.y += Math.sin(clock * 0.37 + 1) * 4 - 4; }
    var steps = 2, h = dt / steps;
    for (var i = 0; i < steps; i++) {
      pos.vx += ((to.x - pos.x) * 34 - pos.vx * 8.6) * h;
      pos.vy += ((to.y - pos.y) * 34 - pos.vy * 8.6) * h;
      pos.x += pos.vx * h;
      pos.y += pos.vy * h;
    }
    // Scrolling the page pushes a little air at it.
    var speed = dt ? (scrollY - lastScroll) / dt : 0;
    lastScroll = scrollY;
    scrollSpeed += (Math.max(-2500, Math.min(2500, speed)) - scrollSpeed) * Math.min(1, dt * 8);
    root.style.transform = 'translate(' + pos.x.toFixed(2) + 'px,' + (pos.y - (open ? 0 : scrollSpeed * 0.006)).toFixed(2) + 'px)';

    if (pointer && now - pointer.at < 6000) {
      look.x = Math.max(-1, Math.min(1, (pointer.x - pos.x - root.offsetWidth / 2) / 420));
      look.y = Math.max(-0.7, Math.min(0.9, (pointer.y - pos.y - root.offsetHeight / 2) / 380));
    } else {
      look.x = (open ? 0 : -0.4) + Math.sin(clock * 0.45) * 0.3;
      look.y = (open ? 0.5 : 0.05) + Math.sin(clock * 0.31) * 0.12;
    }
    if (size !== root.offsetWidth) { size = root.offsetWidth; bot.resize(size, root.offsetHeight); }
    bot.frame(clock, dt, {
      lookX: look.x, lookY: look.y, vx: pos.vx, vy: pos.vy + scrollSpeed * 0.12,
      mood: mood === 'idle' && now < happyUntil ? 'happy' : mood,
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
      var made = lib.createBot(canvas, { accent: accent(), width: size, height: root.offsetHeight });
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
    new MutationObserver(function () { if (bot) bot.setAccent(accent()); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    setTimeout(greet, 3000);
  }

  function start() {
    if (still || saveData) showPicture();
    else (window.requestIdleCallback || setTimeout)(start3D, { timeout: 2500 });
  }
  if (document.readyState === 'complete') start(); else addEventListener('load', start);
})();
