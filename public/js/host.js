/* The host screen: load questions, then run the game on the big screen. */
(function () {
  'use strict';

  var el = MB.el, store = MB.store, Sound = MB.Sound, Quiz = MBQuiz;
  var socket = io();
  var app = document.getElementById('app');
  var joinLine = document.getElementById('joinline');
  var playersBtn = document.getElementById('playersBtn');
  var muteBtn = document.getElementById('muteBtn');
  var endBtn = document.getElementById('endBtn');
  document.getElementById('brand').innerHTML = MB.BOLT + ' <span class="brand-first">Mctaba </span><b>Blitz</b>';

  var quiz = normalise(store.get('quiz'));
  var streakBonus = store.get('streak') !== false;
  var session = store.get('host'); // { pin, hostKey }
  var state = null;
  var viewKey = '';
  var showResults = false;
  var editing = -1;
  var deadline = 0;
  var raf = 0;
  var timers = [];
  var lastSecond = -1;
  var crowd = {}; // lobby avatars already on screen, by player id

  Sound.enabled = true;

  function normalise(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (q) {
      var a = Array.isArray(q.answers) ? q.answers.slice(0, 4).map(String) : [];
      while (a.length < 4) a.push('');
      return {
        question: String(q.question || ''), answers: a,
        correct: Number.isInteger(q.correct) ? q.correct : -1,
        time_limit: Number(q.time_limit) || 20
      };
    });
  }
  function saveQuiz() { store.set('quiz', quiz); }
  function show() {
    app.textContent = '';
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) app.appendChild(arguments[i]);
  }
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; cancelAnimationFrame(raf); }
  function toast(text) {
    var t = el('div', { class: 'toast', role: 'alert', text: text });
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 4000);
  }
  function send(event, data, done) {
    socket.emit(event, data || {}, function (res) {
      if (res && res.error) toast(res.error);
      if (done) done(res || {});
    });
  }
  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = el('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function isLocal() { return /^(localhost|127\.|\[::1\])/.test(location.hostname); }

  // =====================================================================
  // Load questions
  // =====================================================================

  function problemCount() {
    var errors = 0, warnings = 0;
    quiz.forEach(function (q) {
      var v = Quiz.validate(q);
      if (v.errors.length) errors++;
      else if (v.warnings.length) warnings++;
    });
    return { errors: errors, warnings: warnings };
  }

  function loadText(text, label) {
    var list;
    try { list = Quiz.parse(text); } catch (e) {
      return setupView({ kind: 'bad', text: "We couldn't read " + label + '. ' + (/JSON/.test(e.message) || e.name === 'SyntaxError' ? 'The JSON is not valid.' : e.message) });
    }
    if (!list.length) return setupView({ kind: 'bad', text: 'No questions were found in ' + label + '. Check it has a header row and at least one question.' });
    if (quiz.length && !confirm('Replace the ' + quiz.length + ' questions you have now with these ' + list.length + '?')) return;
    quiz = list;
    editing = -1;
    saveQuiz();
    setupView({ kind: 'good', text: 'Loaded ' + list.length + ' questions from ' + label + '.' });
  }
  function loadFile(file) {
    if (!file) return;
    if (file.size > 1024 * 1024) return setupView({ kind: 'bad', text: 'That file is too big to be a question file.' });
    var reader = new FileReader();
    reader.onload = function () { loadText(String(reader.result), file.name); };
    reader.onerror = function () { setupView({ kind: 'bad', text: "We couldn't open that file." }); };
    reader.readAsText(file);
  }

  function problemList(q) {
    var v = Quiz.validate(q);
    var ul = el('ul', { class: 'problems' });
    v.errors.forEach(function (t) { ul.appendChild(el('li', { class: 'err', text: '⛔ ' + t })); });
    v.warnings.forEach(function (t) { ul.appendChild(el('li', { class: 'wrn', text: '⚠️ ' + t + ' It may be hard to read on screen.' })); });
    return { node: ul, v: v };
  }

  function questionCard(q, i, refreshSummary) {
    var checked = problemList(q);
    var card = el('div', { class: 'qcard' });
    var paintState = function (v) {
      card.className = 'qcard' + (v.errors.length ? ' has-error' : v.warnings.length ? ' has-warn' : '');
    };
    paintState(checked.v);

    var move = function (to) {
      if (to < 0 || to >= quiz.length) return;
      var item = quiz.splice(i, 1)[0];
      quiz.splice(to, 0, item);
      editing = editing === i ? to : -1;
      saveQuiz();
      setupView();
    };
    var tools = el('div', { class: 'qtools' },
      el('button', { class: 'icon-btn', title: 'Move up', 'aria-label': 'Move question ' + (i + 1) + ' up', disabled: i === 0, onclick: function () { move(i - 1); } }, '↑'),
      el('button', { class: 'icon-btn', title: 'Move down', 'aria-label': 'Move question ' + (i + 1) + ' down', disabled: i === quiz.length - 1, onclick: function () { move(i + 1); } }, '↓'),
      el('button', { class: 'ghost', onclick: function () { editing = editing === i ? -1 : i; setupView(); } }, editing === i ? 'Done' : '✏️ Edit'),
      el('button', {
        class: 'icon-btn danger', title: 'Delete', 'aria-label': 'Delete question ' + (i + 1),
        onclick: function () {
          if (!confirm('Delete question ' + (i + 1) + '?')) return;
          quiz.splice(i, 1);
          editing = -1;
          saveQuiz();
          setupView();
        }
      }, '🗑'));

    var title = el('h3', { class: q.question.trim() ? '' : 'empty', text: q.question.trim() || 'No question text yet' });
    card.appendChild(el('div', { class: 'qcard-head' }, el('span', { class: 'qnum', text: String(i + 1) }), title, tools));

    if (editing !== i) {
      var chips = el('div', { class: 'chips' });
      var last = q.answers.map(function (a) { return a.trim() !== ''; }).lastIndexOf(true);
      q.answers.forEach(function (a, n) {
        if (n > Math.max(last, 1)) return;
        if (!a.trim()) return chips.appendChild(el('div', { class: 'chip missing', text: 'Answer ' + Quiz.LETTERS[n] + ' is missing' }));
        chips.appendChild(el('div', { class: 'chip t' + n + (q.correct === n ? ' correct' : '') },
          el('span', { html: MB.shapeSVG(n) }), el('span', { text: a }),
          q.correct === n && el('span', { class: 'tick', title: 'Correct answer' }, '✓ correct')));
      });
      card.appendChild(chips);
      card.appendChild(el('div', { class: 'qmeta', text: '⏱ ' + q.time_limit + ' seconds' }));
      card.appendChild(checked.node);
      return card;
    }

    // Inline editor
    var problems = checked.node;
    var counters = [];
    var changed = function () {
      saveQuiz();
      var next = problemList(q);
      problems.replaceWith(next.node);
      problems = next.node;
      paintState(next.v);
      title.textContent = q.question.trim() || 'No question text yet';
      title.className = q.question.trim() ? '' : 'empty';
      counters.forEach(function (fn) { fn(); });
      refreshSummary();
    };
    var counted = function (input, max) {
      var c = el('span', { class: 'small' });
      var paint = function () {
        c.textContent = input.value.trim().length + '/' + max;
        c.className = 'small' + (input.value.trim().length > max ? ' over' : '');
      };
      counters.push(paint);
      paint();
      return c;
    };
    var qInput = el('input', { class: 'field', value: q.question, placeholder: 'Type the question', 'aria-label': 'Question text', maxlength: '300',
      oninput: function () { q.question = qInput.value; changed(); } });
    var form = el('div', { class: 'qedit' }, el('div', { class: 'arow' }, qInput, counted(qInput, Quiz.MAX_QUESTION)),
      el('div', { class: 'small' }, 'Tick the circle next to the correct answer. Leave C and D empty for true or false.'));
    q.answers.forEach(function (a, n) {
      var input = el('input', { class: 'field', value: a, placeholder: 'Answer ' + Quiz.LETTERS[n] + (n > 1 ? ' (optional)' : ''), 'aria-label': 'Answer ' + Quiz.LETTERS[n], maxlength: '150',
        oninput: function () { q.answers[n] = input.value; changed(); } });
      var radio = el('input', { type: 'radio', name: 'correct' + i, 'aria-label': 'Answer ' + Quiz.LETTERS[n] + ' is correct', checked: q.correct === n,
        onchange: function () { q.correct = n; changed(); } });
      form.appendChild(el('div', { class: 'arow' }, radio, el('span', { class: 'chip t' + n, html: MB.shapeSVG(n) }), input, counted(input, Quiz.MAX_ANSWER)));
    });
    var time = el('input', { class: 'field time', type: 'number', min: '5', max: '300', value: String(q.time_limit), id: 'time' + i,
      oninput: function () { q.time_limit = parseInt(time.value, 10) || 0; changed(); } });
    form.appendChild(el('div', { class: 'arow' }, el('label', { for: 'time' + i, class: 'small' }, '⏱ Seconds to answer'), time));
    card.appendChild(form);
    card.appendChild(problems);
    return card;
  }

  function setupView(notice) {
    viewKey = 'setup';
    state = null;
    clearTimers();
    joinLine.hidden = playersBtn.hidden = endBtn.hidden = true;

    var fileInput = el('input', { type: 'file', accept: '.csv,.json,.txt,text/csv,application/json', hidden: true,
      onchange: function () { loadFile(fileInput.files[0]); } });
    var drop = el('div', { class: 'drop',
      ondragover: function (e) { e.preventDefault(); drop.classList.add('over'); },
      ondragleave: function () { drop.classList.remove('over'); },
      ondrop: function (e) { e.preventDefault(); drop.classList.remove('over'); loadFile(e.dataTransfer.files[0]); } },
      el('div', { class: 'big-ico', 'aria-hidden': 'true' }, '📄'),
      el('div', { class: 'head', style: 'font-size:1.3em' }, 'Upload a question file'),
      el('div', { class: 'small' }, 'A .csv or .json file. You can also drag it here.'),
      el('button', { class: 'btn', onclick: function () { fileInput.click(); } }, 'Choose file'), fileInput);

    var paste = el('textarea', { class: 'field', 'aria-label': 'Paste CSV text', placeholder: 'question,answer_a,answer_b,answer_c,answer_d,correct,time_limit\nWhat is iteration?,Doing everything at once,"Improving in rounds, one change at a time",Starting again from zero,Copying a friend,B,20' });
    var pasteBox = el('div', { class: 'card', style: 'display:flex;flex-direction:column;gap:.6em' },
      el('div', { class: 'head', style: 'font-size:1.3em' }, 'Or paste CSV text'),
      paste,
      el('div', { class: 'row' },
        el('button', { class: 'btn light', onclick: function () {
          if (!paste.value.trim()) return toast('Paste some CSV text first.');
          loadText(paste.value, 'the pasted text');
        } }, 'Use this text'),
        el('span', { class: 'small' }, 'Rows copied straight from Google Sheets work too.')));

    var samples = el('div', { class: 'row' },
      el('button', { class: 'ghost', onclick: function () {
        fetch('/samples/mctaba-blitz-questions.csv').then(function (r) { return r.text(); })
          .then(function (t) { loadText(t, 'the sample quiz'); })
          .catch(function () { toast("Couldn't load the sample quiz."); });
      } }, '✨ Try the sample quiz'),
      el('a', { class: 'ghost', href: '/samples/mctaba-blitz-questions.csv', download: true }, '⬇ Sample CSV'),
      el('a', { class: 'ghost', href: '/samples/mctaba-blitz-questions.json', download: true }, '⬇ Sample JSON'),
      el('a', { class: 'ghost', href: '/samples/mctaba-blitz-template.csv', download: true }, '⬇ Blank CSV template'));

    var summary = el('div', {});
    var openBtn = el('button', { class: 'btn big', onclick: openLobby }, 'Open the lobby →');
    var refreshSummary = function () {
      var c = problemCount();
      summary.textContent = '';
      if (!quiz.length) { openBtn.disabled = true; return; }
      openBtn.disabled = c.errors > 0;
      summary.appendChild(c.errors
        ? el('div', { class: 'notice bad', text: quiz.length + ' questions. ' + c.errors + (c.errors === 1 ? ' has a problem' : ' have problems') + ' to fix before you can start (marked in red).' })
        : c.warnings
          ? el('div', { class: 'notice warn', text: quiz.length + ' questions, ready to play. ' + c.warnings + (c.warnings === 1 ? ' has' : ' have') + ' long text that may be hard to read (marked in yellow).' })
          : el('div', { class: 'notice good', text: '✓ ' + quiz.length + ' questions, no problems. Ready to play.' }));
    };
    refreshSummary();

    var list = el('div', { class: 'qlist' });
    quiz.forEach(function (q, i) { list.appendChild(questionCard(q, i, refreshSummary)); });

    var streak = el('input', { type: 'checkbox', checked: streakBonus, onchange: function () { streakBonus = streak.checked; store.set('streak', streakBonus); } });

    show(el('div', { class: 'setup' },
      el('h1', {}, 'Load questions'),
      el('p', { class: 'lead' }, 'Upload a file and the game builds itself. Check the preview, fix anything in red, then open the lobby.'),
      notice && el('div', { class: 'notice ' + notice.kind, role: 'status', text: notice.text }),
      el('div', { class: 'load-grid' }, drop, pasteBox),
      samples,
      quiz.length ? el('h2', { style: 'margin-top:.6em' }, 'Preview') : null,
      summary,
      list,
      el('div', { class: 'row' },
        el('button', { class: 'btn light', onclick: function () {
          quiz.push(Quiz.blank());
          editing = quiz.length - 1;
          saveQuiz();
          setupView();
          window.scrollTo(0, document.body.scrollHeight);
        } }, '+ Add a question')),
      el('div', { class: 'sticky-bar' },
        el('div', { class: 'row' },
          el('label', { class: 'switch' }, streak, 'Streak bonus (+100 from the 3rd correct answer in a row)'),
          el('button', { class: 'ghost', disabled: !quiz.length, onclick: function () {
            download('mctaba-blitz-questions.json', JSON.stringify(Quiz.toGame(quiz), null, 2) + '\n', 'application/json');
          } }, '⬇ Download as JSON'),
          el('button', { class: 'ghost danger', disabled: !quiz.length, onclick: function () {
            if (!confirm('Clear all ' + quiz.length + ' questions?')) return;
            quiz = []; editing = -1; saveQuiz(); setupView();
          } }, 'Clear')),
        openBtn)));
  }

  function openLobby() {
    Sound.unlock();
    if (problemCount().errors || !quiz.length) return;
    send('host:create', { questions: Quiz.toGame(quiz), streakBonus: streakBonus }, function (res) {
      if (!res.ok) return;
      session = { pin: res.pin, hostKey: res.hostKey };
      store.set('host', session);
      showResults = false;
      crowd = {};
      viewKey = '';
      render(res.state);
    });
  }

  // =====================================================================
  // The game
  // =====================================================================

  function joinUrl() { return location.origin + '/?pin=' + state.pin; }

  function lobbyView(s) {
    var grid = el('div', { class: 'crowd', id: 'crowd' });
    var streak = el('input', { type: 'checkbox', checked: s.streakBonus, id: 'streakToggle',
      onchange: function () { streakBonus = streak.checked; store.set('streak', streakBonus); send('host:streak', { on: streak.checked }); } });
    show(el('div', { class: 'lobby' },
      isLocal() && el('div', { class: 'notice warn' }, 'This address only works on this laptop. For students at home, open this host screen through your tunnel or deployed link (see the README), so the join link and QR code point to it.'),
      el('div', { class: 'lobby-top' },
        el('div', { class: 'join-card' },
          el('div', { class: 'step' }, 'Join at'),
          el('div', { class: 'url', text: location.host }),
          el('div', { class: 'step', style: 'margin-top:.4em' }, 'Game PIN'),
          el('div', { class: 'pin', text: s.pin.slice(0, 3) + ' ' + s.pin.slice(3) })),
        el('div', { class: 'qr' }, el('img', { alt: 'QR code for the join link', src: '/api/qr?text=' + encodeURIComponent(joinUrl()) }))),
      el('div', { class: 'lobby-bar' },
        el('div', { class: 'count-pill', id: 'count' }),
        el('div', { class: 'row' },
          el('button', { class: 'ghost', onclick: function () {
            if (s.players.length && !confirm('Go back to the questions? This closes the lobby and players will need to join again.')) return;
            leaveGame();
          } }, '← Edit questions'),
          el('label', { class: 'switch' }, streak, 'Streak bonus'),
          el('button', { class: 'btn big', id: 'startBtn', onclick: function () { Sound.unlock(); send('host:start'); } }, 'Start ▶'))),
      grid));
    crowd = {};
    lobbyUpdate(s, true);
  }

  function lobbyUpdate(s, quiet) {
    var grid = document.getElementById('crowd');
    if (!grid) return;
    var seen = {};
    s.players.slice().sort(function (a, b) { return a.nickname.localeCompare(b.nickname); });
    s.players.forEach(function (p) {
      seen[p.id] = true;
      if (!crowd[p.id]) {
        crowd[p.id] = el('div', { class: 'person pop' },
          MB.avatarEl(p.avatar, p.color),
          el('div', { class: 'name', text: p.nickname }),
          el('button', { class: 'kick', title: 'Remove ' + p.nickname, 'aria-label': 'Remove ' + p.nickname,
            onclick: function () { kick(p); } }, '✕'));
        grid.appendChild(crowd[p.id]);
        if (!quiet) Sound.join();
      }
      crowd[p.id].classList.toggle('away', !p.connected);
    });
    Object.keys(crowd).forEach(function (id) {
      if (!seen[id]) { crowd[id].remove(); delete crowd[id]; }
    });
    var empty = grid.querySelector('.empty');
    if (!s.players.length && !empty) grid.appendChild(el('div', { class: 'empty bob' }, 'Waiting for players to join…'));
    if (s.players.length && empty) empty.remove();
    var count = document.getElementById('count');
    count.textContent = '';
    count.appendChild(el('b', { text: String(s.players.length) }));
    count.appendChild(document.createTextNode(s.players.length === 1 ? ' player' : ' players'));
    document.getElementById('startBtn').disabled = !s.players.length;
    document.getElementById('streakToggle').checked = s.streakBonus;
  }

  function kick(p) {
    if (confirm('Remove ' + p.nickname + ' from the game? That nickname will not be able to rejoin.')) send('host:kick', { playerId: p.id });
  }

  function tilesEl(s, reveal) {
    var tiles = el('div', { class: 'tiles' });
    var long = s.question.answers.some(function (a) { return a.length > 45; });
    s.question.answers.forEach(function (text, i) {
      var right = reveal && reveal.correct === i;
      tiles.appendChild(el('div', { class: 'tile t' + i + (long ? ' long' : '') + (reveal ? (right ? ' right' : ' dim') : '') },
        el('span', { html: MB.shapeSVG(i) }), el('span', { class: 'tile-text', text: text }),
        right && el('span', { class: 'mark', 'aria-label': 'Correct answer' }, '✓')));
    });
    return tiles;
  }
  function qHeader(s) {
    return [
      el('div', { class: 'q-meta' },
        el('span', { text: 'Question ' + (s.qIndex + 1) + ' of ' + s.total }),
        el('span', { text: s.question.timeLimit + ' seconds' })),
      el('div', { class: 'q-text' + (s.question.text.length > 80 ? ' long' : ''), text: s.question.text })
    ];
  }

  function getReadyView(s) {
    show(el('div', { class: 'qview' }, qHeader(s),
      el('div', { class: 'q-mid' }, el('div', { class: 'get-ready bob' }, 'Get ready…'))));
    Sound.question();
  }

  var RING = 2 * Math.PI * 45;
  function questionView(s) {
    lastSecond = -1;
    show(el('div', { class: 'qview' }, qHeader(s),
      el('div', { class: 'q-mid' },
        el('div', { class: 'ring', id: 'ring', html:
          '<svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="45"/>' +
          '<circle class="fill" id="ringFill" cx="50" cy="50" r="45" stroke-dasharray="' + RING.toFixed(2) + '"/></svg>' +
          '<div class="num" id="ringNum" aria-live="off"></div>' }),
        el('div', { class: 'answers-in' }, el('b', { id: 'answersIn', text: String(s.answersIn) }), el('span', { id: 'answersOf' }))),
      tilesEl(s),
      el('div', { class: 'h-actions' },
        el('button', { class: 'ghost', onclick: function () { send('host:next'); } }, 'Skip the timer ⏭'))));
    answersUpdate(s.answersIn, s.players.length);
    tick();
  }
  function answersUpdate(n, total) {
    var a = document.getElementById('answersIn'), of = document.getElementById('answersOf');
    if (!a) return;
    if (a.textContent !== String(n)) { a.textContent = String(n); Sound.answer(); }
    of.textContent = 'of ' + total + (n === 1 && total === 1 ? ' answer' : ' answers') + ' in';
  }
  function tick() {
    cancelAnimationFrame(raf);
    var fill = document.getElementById('ringFill');
    if (!fill || !state || state.phase !== 'question') return;
    var total = state.question.timeLimit * 1000;
    var left = Math.max(0, deadline - Date.now());
    var second = Math.ceil(left / 1000);
    fill.style.strokeDashoffset = (RING * (1 - left / total)).toFixed(2);
    if (second !== lastSecond) {
      lastSecond = second;
      document.getElementById('ringNum').textContent = String(second);
      var hurry = second <= 5;
      document.getElementById('ring').classList.toggle('hurry', hurry && second > 0);
      if (hurry && second > 0) Sound.tick(second <= 2);
    }
    if (left > 0) raf = requestAnimationFrame(tick);
  }

  function revealView(s) {
    var last = s.qIndex >= s.total - 1;
    var bars = el('div', { class: 'bars' });
    var most = Math.max.apply(null, s.reveal.counts.concat([1]));
    s.reveal.counts.forEach(function (n, i) {
      var right = s.reveal.correct === i;
      var fill = el('div', { class: 'bar-fill' });
      bars.appendChild(el('div', { class: 'bar t' + i + (right ? '' : ' wrong') },
        el('div', { class: 'bar-count' }, right && el('span', { class: 'tick' }, '✓ '), String(n)),
        fill,
        el('div', { class: 'bar-base tile t' + i, html: MB.shapeSVG(i) })));
      later(function () { fill.style.height = ((n / most) * 5).toFixed(2) + 'em'; }, 80);
    });
    var gotIt = s.reveal.counts[s.reveal.correct];
    show(el('div', { class: 'qview' }, qHeader(s),
      el('div', { class: 'q-mid' }, bars),
      tilesEl(s, s.reveal),
      el('div', { class: 'h-actions' },
        el('span', { class: 'small', text: gotIt + ' of ' + s.players.length + ' got it right' }),
        el('button', { class: 'btn big', onclick: function () { send('host:next'); } }, last ? 'Show the podium 🏆' : 'Next: scoreboard →'))));
    Sound.reveal();
  }

  function scoreboardView(s) {
    var ROW = 5.2;
    var rows = el('div', { class: 'board-rows' });
    var items = s.scoreboard.map(function (r) {
      var place = el('span', { class: 'place', text: r.prevRank && r.prevRank <= 5 ? String(r.prevRank) : '' });
      var score = el('span', { class: 'score', text: String(r.prevScore) });
      var gain = el('span', { class: 'gain' + (r.gain ? '' : ' zero'), text: '+' + r.gain, style: 'visibility:hidden' });
      var from = r.prevRank && r.prevRank <= 5 ? r.prevRank - 1 : 5;
      var node = el('div', { class: 'board-row', style: 'transform:translateY(' + from * ROW + 'em);opacity:' + (from < 5 ? 1 : 0) },
        place, MB.avatarEl(r.avatar, r.color), el('span', { class: 'name', text: r.nickname }), gain, score);
      rows.appendChild(node);
      return { r: r, node: node, place: place, score: score, gain: gain };
    });
    show(el('div', { class: 'board' },
      el('h1', {}, 'Scoreboard'),
      rows,
      el('div', { class: 'h-actions' },
        el('span', { class: 'small', text: 'Next up: question ' + (s.qIndex + 2) + ' of ' + s.total }),
        el('button', { class: 'btn big', onclick: function () { send('host:next'); } }, 'Next question →'))));
    Sound.board();

    later(function () {
      items.forEach(function (it) { it.gain.style.visibility = 'visible'; it.gain.classList.add('pop'); });
    }, 500);
    later(function () {
      var start = Date.now();
      items.forEach(function (it) {
        var to = it.r.rank <= 5 ? it.r.rank - 1 : 5;
        it.node.style.transform = 'translateY(' + to * ROW + 'em)';
        it.node.style.opacity = to < 5 ? 1 : 0;
        it.node.classList.toggle('first', it.r.rank === 1);
        it.place.textContent = String(it.r.rank);
      });
      (function count() {
        var k = Math.min(1, (Date.now() - start) / 900);
        items.forEach(function (it) { it.score.textContent = String(Math.round(it.r.prevScore + (it.r.score - it.r.prevScore) * k)); });
        if (k < 1) raf = requestAnimationFrame(count);
      })();
    }, 1500);
  }

  function rankingEl(players) {
    var list = el('div', { class: 'ranking fade-up' });
    players.forEach(function (p) {
      list.appendChild(el('div', { class: 'rank-row' },
        el('span', { class: 'place', text: MB.ordinal(p.rank) }), MB.avatarEl(p.avatar, p.color),
        el('span', { class: 'name', text: p.nickname }), el('span', { class: 'score', text: String(p.score) })));
    });
    return list;
  }

  function podiumView(s) {
    var players = s.results.players;
    var stand = function (n) {
      var p = players[n - 1];
      if (!p) return el('div', { class: 'stand s' + n });
      return el('div', { class: 'stand s' + n, id: 'stand' + n },
        MB.avatarEl(p.avatar, p.color), el('div', { class: 'name', text: p.nickname }),
        el('div', { class: 'pts', text: p.score + ' points' }), el('div', { class: 'block', text: String(n) }));
    };
    var after = el('div', { style: 'width:100%;display:flex;flex-direction:column;align-items:center;gap:1em' });
    var skip = el('button', { class: 'ghost', onclick: function () { clearTimers(); finish(true); } }, 'Skip the animation');
    show(el('div', { class: 'podium-view' },
      el('h1', {}, '🏆 The Mctaba Blitz podium'),
      el('div', { class: 'podium' }, stand(2), stand(1), stand(3)),
      after, skip));

    var up = function (n) { var node = document.getElementById('stand' + n); if (node) node.classList.add('up'); };
    function finish(instant) {
      [1, 2, 3].forEach(up);
      skip.remove();
      if (after.firstChild) return;
      after.appendChild(el('div', { class: 'row' },
        el('button', { class: 'btn big', onclick: function () { showResults = true; viewKey = ''; render(state); } }, 'See the results →')));
      after.appendChild(el('h2', {}, 'Everyone who played'));
      after.appendChild(rankingEl(players));
      if (!instant) return;
    }
    if (s.podiumElapsedMs > 9000) return finish(true);

    later(function () { Sound.drum(); }, 300);
    later(function () { up(3); Sound.step(0); }, 1300);
    later(function () { Sound.drum(); }, 2900);
    later(function () { up(2); Sound.step(1); }, 3900);
    later(function () { Sound.drum(); }, 5500);
    later(function () { up(1); Sound.fanfare(); MB.confetti(9000); }, 6500);
    later(function () { finish(false); }, 9000);
  }

  function resultsView(s) {
    var res = s.results;
    var table = el('table', { class: 'res' });
    var head = el('tr', {}, el('th', {}, '#'), el('th', { style: 'text-align:left' }, 'Player'), el('th', {}, 'Score'), el('th', {}, 'Correct'));
    res.questions.forEach(function (q, i) { head.appendChild(el('th', { title: q.question, text: 'Q' + (i + 1) })); });
    table.appendChild(el('thead', {}, head));
    var body = el('tbody', {});
    res.players.forEach(function (p) {
      var tr = el('tr', {}, el('td', { text: String(p.rank) }),
        el('td', { class: 'who' }, el('div', { class: 'wrap' }, MB.avatarEl(p.avatar, p.color), el('span', { text: p.nickname }))),
        el('td', { text: String(p.score) }), el('td', { text: p.correctCount + '/' + res.questions.length }));
      p.marks.forEach(function (m) {
        tr.appendChild(el('td', {}, m === 1 ? el('span', { class: 'm y', title: 'Right', 'aria-label': 'Right' }, '✓')
          : m === 0 ? el('span', { class: 'm n', title: 'Wrong', 'aria-label': 'Wrong' }, '✗')
            : el('span', { class: 'm x', title: 'No answer', 'aria-label': 'No answer' }, '–')));
      });
      body.appendChild(tr);
    });
    table.appendChild(body);

    var hard = el('div', { class: 'hard' });
    res.hardest.forEach(function (q) {
      hard.appendChild(el('div', { class: 'hard-row' },
        el('span', { class: 'pct', text: q.percent + '%' }),
        el('span', { class: 'txt' }, 'Q' + (q.index + 1) + '. ' + q.question,
          el('small', { text: q.correctCount + ' of ' + res.players.length + ' got it right. Right answer: ' + q.correctAnswer }))));
    });

    show(el('div', { class: 'results' },
      el('div', { class: 'row between' },
        el('h1', {}, 'Results'),
        el('div', { class: 'row' },
          el('button', { class: 'ghost', onclick: function () { showResults = false; viewKey = ''; render(state); } }, '← Podium'),
          el('button', { class: 'ghost', onclick: function () { if (confirm('Start a new game with the same questions? Download the results first if you want to keep them.')) { clearSession(); openLobby(); } } }, '↻ Play again'),
          el('button', { class: 'ghost', onclick: function () { if (confirm('Close this game and go back to the questions? Download the results first if you want to keep them.')) leaveGame(); } }, 'Edit questions'),
          el('button', { class: 'btn', onclick: function () {
            send('host:resultsCsv', {}, function (r) {
              if (!r.ok) return;
              var day = new Date().toISOString().slice(0, 10);
              download('mctaba-blitz-results-' + day + '.csv', String.fromCharCode(0xFEFF) + r.csv, 'text/csv;charset=utf-8');
            });
          } }, '⬇ Download results CSV'))),
      el('div', { class: 'table-wrap' }, table),
      el('p', { class: 'small' }, '✓ right   ✗ wrong   – no answer. Scores live only in this game: download the CSV to keep them.'),
      el('h2', {}, 'Hardest questions'),
      el('p', { class: 'small' }, 'The questions the fewest players got right. Good ones to go over again.'),
      hard));
  }

  function render(s) {
    state = s;
    if (s.remainingMs != null) deadline = Date.now() + s.remainingMs;

    joinLine.hidden = s.phase === 'lobby';
    joinLine.textContent = '';
    joinLine.appendChild(el('span', { class: 'addr', text: 'Join at ' + location.host }));
    joinLine.appendChild(el('span', { class: 'pin-part' }, 'PIN ', el('b', { text: s.pin.slice(0, 3) + ' ' + s.pin.slice(3) })));
    playersBtn.hidden = endBtn.hidden = false;
    playersBtn.textContent = '👥 ' + s.players.length;
    if (document.getElementById('playersModal')) playersModal();

    var key = s.phase + ':' + s.qIndex + (showResults ? ':results' : '');
    if (key === viewKey) {
      if (s.phase === 'lobby') lobbyUpdate(s);
      if (s.phase === 'question') { answersUpdate(s.answersIn, s.players.length); tick(); }
      return;
    }
    viewKey = key;
    clearTimers();
    window.scrollTo(0, 0);
    if (s.phase === 'lobby') lobbyView(s);
    else if (s.phase === 'getready') getReadyView(s);
    else if (s.phase === 'question') questionView(s);
    else if (s.phase === 'reveal') revealView(s);
    else if (s.phase === 'scoreboard') scoreboardView(s);
    else if (s.phase === 'podium') (showResults ? resultsView : podiumView)(s);
  }

  // ---------- players panel (remove a player at any point) ----------

  function playersModal() {
    var old = document.getElementById('playersModal');
    if (old) old.remove();
    if (!state) return;
    var list = el('div', { class: 'list' });
    state.players.forEach(function (p) {
      list.appendChild(el('div', { class: 'rank-row' }, MB.avatarEl(p.avatar, p.color),
        el('span', { class: 'name', text: p.nickname + (p.connected ? '' : ' (away)') }),
        el('span', { class: 'score', text: String(p.score) }),
        el('button', { class: 'ghost danger', onclick: function () { kick(p); } }, 'Remove')));
    });
    if (!state.players.length) list.appendChild(el('p', { class: 'small' }, 'Nobody has joined yet.'));
    var close = function () { back.remove(); };
    var back = el('div', { class: 'modal-back', id: 'playersModal', onclick: function (e) { if (e.target === back) close(); } },
      el('div', { class: 'modal', role: 'dialog', 'aria-label': 'Players' },
        el('div', { class: 'row between' }, el('h2', { text: 'Players (' + state.players.length + ')' }), el('button', { class: 'ghost', onclick: close }, 'Close')),
        list));
    document.body.appendChild(back);
  }
  playersBtn.addEventListener('click', playersModal);

  // ---------- top bar ----------

  function paintMute() {
    muteBtn.textContent = Sound.muted ? '🔇' : '🔊';
    muteBtn.appendChild(el('span', { class: 'lbl', text: Sound.muted ? ' Sound off' : ' Sound on' }));
    muteBtn.title = Sound.muted ? 'Sound is off' : 'Sound is on';
    muteBtn.setAttribute('aria-pressed', String(Sound.muted));
  }
  muteBtn.addEventListener('click', function () { Sound.setMuted(!Sound.muted); paintMute(); if (!Sound.muted) Sound.join(); });
  paintMute();
  document.getElementById('fullBtn').addEventListener('click', function () {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  });
  endBtn.addEventListener('click', function () {
    if (confirm('End this game for everyone and go back to the questions?')) leaveGame();
  });
  document.addEventListener('pointerdown', function () { Sound.unlock(); }, { once: true });

  function clearSession() { session = null; store.remove('host'); }
  function leaveGame() {
    socket.emit('host:close', {}, function () {});
    clearSession();
    showResults = false;
    setupView();
  }

  // ---------- connection ----------

  socket.on('host:state', function (s) { if (session && s.pin === session.pin) render(s); });
  socket.on('host:answers', function (d) { if (state && state.phase === 'question') { state.answersIn = d.answersIn; answersUpdate(d.answersIn, d.players); } });
  socket.on('game:closed', function () {
    if (!session) return;
    clearSession();
    setupView({ kind: 'warn', text: 'That game was closed.' });
  });
  socket.on('connect', function () {
    if (!session) return;
    socket.emit('host:resume', session, function (res) {
      if (res && res.ok) { viewKey = ''; return render(res.state); }
      clearSession();
      setupView(state ? { kind: 'warn', text: 'The game server restarted, so that game was lost. Open a new lobby to play again.' } : null);
    });
  });

  if (!session) setupView();
  else show(el('div', { class: 'p-center' }, el('div', { class: 'spinner' })));
})();
