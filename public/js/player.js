/* The player screen: PIN, nickname and avatar, then answer tiles. */
(function () {
  'use strict';

  var el = MB.el, store = MB.store, icon = MB.icon, toast = MB.toast;
  var socket = io();
  var app = document.getElementById('app');
  var meChip = document.getElementById('me');
  var offline = document.getElementById('offline');
  var icon0 = MB.icon;
  var Sound = MB.Sound;
  var soundBtn = document.getElementById('soundBtn');
  Sound.enabled = true;
  Sound.musicFile = '/audio/game-music-small.mp3'; // a lighter copy, kinder to mobile data
  function paintSound() {
    soundBtn.innerHTML = icon0(Sound.muted ? 'mute' : 'sound');
    soundBtn.setAttribute('aria-label', Sound.muted ? 'Sound is off. Turn sound on' : 'Sound is on. Turn sound off');
    soundBtn.setAttribute('aria-pressed', String(Sound.muted));
  }
  soundBtn.addEventListener('click', function () { Sound.setMuted(!Sound.muted); paintSound(); if (!Sound.muted) Sound.join(); });
  document.addEventListener('pointerdown', function () { Sound.unlock(); }, { once: true });
  document.getElementById('brand').innerHTML = MB.BOLT + ' <span class="brand-first">Mctaba </span><b>Blitz</b>';
  paintSound();
  offline.textContent = '';
  offline.appendChild(el('span', { class: 'spinner' }));
  offline.appendChild(document.createTextNode('Reconnecting...'));

  var session = store.get('player'); // { pin, playerId, token }
  var state = null; // latest game state from the server
  var viewKey = '';
  var draft = { pin: '', nickname: '', avatar: MB.AVATAR_NAMES[Math.floor(Math.random() * 12)], color: Math.floor(Math.random() * 6) };
  var deadline = 0;
  var raf = 0;

  function show() {
    app.textContent = '';
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) app.appendChild(arguments[i]);
    window.scrollTo(0, 0);
  }
  function center() {
    var box = el('div', { class: 'p-center enter' });
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) box.appendChild(arguments[i]);
    return box;
  }
  function dots() { return el('span', { class: 'waiting-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')); }
  function setMe(me) {
    meChip.hidden = !me;
    if (!me) return;
    meChip.textContent = '';
    meChip.appendChild(MB.avatarEl(me.avatar, me.color));
    meChip.appendChild(el('span', { class: 'name', text: me.nickname }));
    meChip.appendChild(el('span', { class: 'score', text: String(me.score) }));
  }
  function forget() {
    session = null;
    state = null;
    viewKey = '';
    store.remove('player');
    setMe(null);
    cancelAnimationFrame(raf);
    Sound.music(null);
  }
  function fail(node, text) {
    Sound.oops();
    node.textContent = text;
    node.classList.remove('nudge');
    void node.offsetWidth;
    node.classList.add('nudge');
  }
  // Counts a number up once, quickly. Used for points.
  function countUp(node, to, prefix, suffix) {
    var start = Date.now();
    (function step() {
      var k = Math.min(1, (Date.now() - start) / 600);
      node.textContent = prefix + Math.round(to * (1 - Math.pow(1 - k, 3))) + suffix;
      if (k < 1) requestAnimationFrame(step);
    })();
  }

  // ---------- joining ----------

  function pinView(message) {
    viewKey = 'pin';
    var error = el('p', { class: 'error-msg', role: 'alert', text: message || '' });
    var input = el('input', {
      class: 'field pin-input', id: 'pin', inputmode: 'numeric', autocomplete: 'off', maxlength: '7',
      placeholder: 'Game PIN', 'aria-label': 'Game PIN', value: draft.pin
    });
    var go = function (e) {
      if (e) e.preventDefault();
      var pin = input.value.replace(/\D/g, '');
      if (pin.length !== 6) return fail(error, 'The game PIN has 6 digits. Look at the big screen.');
      socket.emit('player:check', { pin: pin }, function (res) {
        if (res && res.ok) { draft.pin = pin; profileView(); } else fail(error, (res && res.error) || 'Could not check that PIN.');
      });
    };
    show(center(
      el('h1', { class: 'brand logo-big', html: MB.BOLT + '<span>Mctaba <b>Blitz</b></span>' }),
      el('form', { class: 'stack', onsubmit: go },
        input,
        el('button', { class: 'btn big', type: 'submit' }, 'Enter'),
        error)
    ));
    if (draft.pin.length === 6 && !message) go();
  }

  function profileView(message) {
    viewKey = 'profile';
    var error = el('p', { class: 'error-msg', role: 'alert', text: message || '' });
    var preview = el('span', { class: 'avatar' });
    var count = el('div', { class: 'count' });
    var name = el('input', {
      class: 'field', id: 'nick', maxlength: '15', autocomplete: 'off', autocapitalize: 'words',
      spellcheck: 'false', placeholder: 'Your maker name', value: draft.nickname,
      oninput: function () { draft.nickname = name.value; count.textContent = name.value.length + '/15'; }
    });
    count.textContent = draft.nickname.length + '/15';
    var picker = el('div', { class: 'picker', role: 'group', 'aria-label': 'Choose your avatar' });
    var dotsRow = el('div', { class: 'dots', role: 'group', 'aria-label': 'Choose a background colour' });

    function paint() {
      preview.innerHTML = MB.avatarSVG(draft.avatar, draft.color);
      preview.classList.remove('scale-in');
      void preview.offsetWidth;
      preview.classList.add('scale-in');
      picker.textContent = '';
      MB.AVATAR_NAMES.forEach(function (key) {
        picker.appendChild(el('button', {
          class: 'pick', type: 'button', 'aria-pressed': String(key === draft.avatar),
          'aria-label': MB.AVATARS[key].label, title: MB.AVATARS[key].label,
          onclick: function () { draft.avatar = key; paint(); }
        }, MB.avatarEl(key, draft.color)));
      });
      dotsRow.textContent = '';
      MB.BACKGROUNDS.forEach(function (hex, i) {
        dotsRow.appendChild(el('button', {
          class: 'dot', type: 'button', style: 'background:' + hex, 'aria-pressed': String(i === draft.color),
          'aria-label': 'Background colour ' + (i + 1),
          onclick: function () { draft.color = i; paint(); }
        }));
      });
    }
    paint();

    var button = el('button', { class: 'btn big', type: 'submit' }, "I'm ready!");
    var join = function (e) {
      e.preventDefault();
      if (!name.value.trim()) { fail(error, 'Type your maker name first.'); name.focus(); return; }
      button.disabled = true;
      socket.emit('player:join', { pin: draft.pin, nickname: name.value, avatar: draft.avatar, color: draft.color }, function (res) {
        button.disabled = false;
        if (res && res.ok) return joined(res);
        if (res && res.gone) { draft.pin = ''; return pinView(res.error); }
        fail(error, (res && res.error) || 'Could not join. Try again.');
      });
    };

    show(el('form', { class: 'stack enter', onsubmit: join },
      el('div', { class: 'safety' },
        el('span', { class: 'ico-wrap', html: icon('shield') }),
        el('span', {}, 'Use your maker name, never your real name.')),
      el('div', { class: 'name-row' }, preview,
        el('div', {}, el('label', { class: 'label', for: 'nick' }, 'Nickname'), name, count)),
      error,
      el('div', {}, el('span', { class: 'label' }, 'Pick your character'), picker),
      el('div', {}, el('span', { class: 'label' }, 'Pick a colour'), dotsRow),
      button,
      el('button', { class: 'ghost', type: 'button', style: 'align-self:center', onclick: function () { draft.pin = ''; pinView(); } }, 'Change game PIN')
    ));
  }

  function joined(res) {
    if (!session) Sound.join();
    session = { pin: res.pin, playerId: res.playerId, token: res.token };
    store.set('player', session);
    render(res.state);
  }

  function rejoin() {
    socket.emit('player:rejoin', session, function (res) {
      if (res && res.ok) return joined(res);
      forget();
      pinView(res && res.gone ? 'That game has ended. Enter a new PIN to play.' : '');
    });
  }

  // ---------- in the game ----------

  function messageView(iconName, title, text, button) {
    show(center(
      el('div', { class: 'badge late', html: icon(iconName) }),
      el('h1', { class: 'p-title', text: title }),
      el('p', { class: 'p-sub', text: text }),
      button !== false && el('button', { class: 'btn', onclick: function () { draft.pin = ''; pinView(); } }, 'Join a game')
    ));
  }

  function tick() {
    cancelAnimationFrame(raf);
    var bar = document.getElementById('timefill');
    if (!bar || !state || state.phase !== 'question') return;
    var total = state.question.timeLimit * 1000;
    var left = Math.max(0, deadline - Date.now());
    if ((left <= 5000 && left > 0) !== Sound.urgent) Sound.hurry(left <= 5000 && left > 0);
    bar.style.transform = 'scaleX(' + (left / total).toFixed(4) + ')';
    bar.parentNode.classList.toggle('hurry', left <= 5000);
    if (left > 0) raf = requestAnimationFrame(tick);
  }

  function qMeta(s) {
    return el('div', { class: 'p-qmeta' },
      el('span', { text: 'Question ' + (s.qIndex + 1) + ' of ' + s.total }),
      s.question.double ? el('span', { class: 'tag double' }, '2× Double points')
        : s.me.streak >= 2 ? el('span', { class: 'tag hot' }, el('span', { class: 'ico-wrap', html: icon('flame') }), s.me.streak + ' in a row') : null);
  }

  function questionView(s) {
    var tiles = el('div', { class: 'tiles' + (s.question.answers.length <= 2 ? ' two' : '') });
    s.question.answers.forEach(function (text, i) {
      tiles.appendChild(el('button', {
        class: 'tile t' + i, type: 'button', 'aria-label': MB.TILES[i].name + ': ' + text,
        onclick: function () {
          if (state.answered !== null && state.answered !== undefined) return;
          state.answered = i;
          Sound.lock();
          lockedView(i);
          viewKey = keyOf(state);
          socket.emit('player:answer', { choice: i }, function (res) {
            if (res && res.error && state && state.phase === 'question' && !/already/.test(res.error)) {
              state.answered = null;
              viewKey = '';
              render(state);
              toast(res.error, 'bad');
            }
          });
        }
      }, el('span', { html: MB.shapeSVG(i) }), el('span', { class: 'tile-text', text: text })));
    });
    show(el('div', { class: 'p-question enter' + (s.question.image ? ' has-pic' : '') },
      qMeta(s),
      el('div', { class: 'timebar' }, el('i', { id: 'timefill' })),
      el('p', { class: 'p-qtext', text: s.question.text }),
      MB.pictureEl(s.question.image),
      tiles));
    tick();
  }

  function lockedView(choice) {
    cancelAnimationFrame(raf);
    var t = MB.TILES[choice];
    show(center(
      el('div', { class: 'badge scale-in', style: 'background:' + t.color + ';color:' + t.ink, html: MB.shapeSVG(choice) }),
      el('h1', { class: 'p-title' }, 'Answer locked in!'),
      el('p', { class: 'p-sub' }, 'Waiting for the others', dots())
    ));
  }

  function resultView(s) {
    var r = s.result;
    if (!r) {
      return show(center(
        MB.avatarEl(s.me.avatar, s.me.color, 'huge'),
        el('h1', { class: 'p-title' }, "You're in!"),
        el('p', { class: 'p-sub' }, 'The next question is coming up', dots())));
    }
    var rank = null;
    if (r.isLast) rank = el('p', { class: 'rank-line' }, 'Final places are coming up on the big screen!');
    else if (r.rank === 1) rank = el('p', { class: 'rank-line' }, "You're in ", el('b', {}, '1st'), ' place!');
    else if (r.behind) {
      rank = el('p', { class: 'rank-line' }, "You're ", el('b', { text: MB.ordinal(r.rank) }),
        r.behind.points > 0 ? ', ' + r.behind.points + ' points behind ' : ', level on points with ', el('b', { text: r.behind.nickname }));
    }
    var tags = el('div', { class: 'row', style: 'justify-content:center' },
      r.correct && r.double && el('span', { class: 'tag double' }, '2× Double points'),
      r.streak >= 2 && el('span', { class: 'tag hot' }, el('span', { class: 'ico-wrap', html: icon('flame') }),
        r.streak + ' in a row' + (r.bonus ? ', +' + r.bonus + ' bonus' : '')));

    if (r.correct) {
      var pts = el('p', { class: 'points', text: '+0' });
      show(center(
        el('div', { class: 'badge good scale-in', html: icon('check') }),
        el('h1', { class: 'p-title' }, 'Correct!'),
        pts, tags, rank));
      countUp(pts, r.points, '+', '');
      Sound.correct();
    } else {
      Sound.wrong();
      show(center(
        el('div', { class: 'badge ' + (r.answered ? 'bad' : 'late') + ' scale-in', html: icon(r.answered ? 'x' : 'clock') }),
        el('h1', { class: 'p-title', text: r.answered ? 'Not this time' : "Time's up!" }),
        el('p', { class: 'p-sub' }, 'The right answer: ', el('b', { style: 'color:#fff', text: r.correctText })),
        rank));
    }
  }

  function finalView(s) {
    if (!s.final) {
      return show(center(
        MB.avatarEl(s.me.avatar, s.me.color, 'huge'),
        el('h1', { class: 'p-title' }, 'Drum roll', dots()),
        el('p', { class: 'p-sub' }, 'Watch the big screen for the podium!')));
    }
    var f = s.final;
    if (f.rank <= 3) { MB.confetti(4500); Sound.fanfare(); } else Sound.reveal();
    var pts = el('p', { class: 'points', text: '0 points' });
    show(center(
      MB.avatarEl(s.me.avatar, s.me.color, 'huge scale-in'),
      f.rank <= 3 && el('span', { class: 'tag double' }, el('span', { class: 'ico-wrap', html: icon('trophy') }), 'On the podium'),
      el('h1', { class: 'p-title' }, 'You finished ', MB.ordinal(f.rank), '!'),
      pts,
      el('span', { class: 'tag', text: f.correctCount + ' of ' + s.total + ' correct' }),
      el('p', { class: 'p-sub' }, 'Great playing, ', el('b', { text: s.me.nickname }), '!')
    ));
    countUp(pts, f.score, '', ' points');
  }

  // The reveal and the scoreboard show the same thing on a phone.
  function keyOf(s) {
    var answered = s.answered !== null && s.answered !== undefined;
    return (s.phase === 'scoreboard' ? 'reveal' : s.phase) + ':' + s.qIndex + ':' +
      (answered ? 'a' : '') + (s.final ? 'f' : '') + (s.result ? 'r' : '');
  }

  function render(s) {
    state = s;
    setMe(s.me);
    if (s.remainingMs != null) deadline = Date.now() + s.remainingMs;
    var answered = s.answered !== null && s.answered !== undefined;
    var key = keyOf(s);
    Sound.music(s.phase === 'podium' ? null : 'lobby');
    if (key === viewKey) { if (s.phase === 'question') tick(); return; }
    viewKey = key;
    cancelAnimationFrame(raf);

    if (s.phase === 'lobby') {
      show(center(
        MB.avatarEl(s.me.avatar, s.me.color, 'huge scale-in'),
        el('h1', { class: 'p-title' }, "You're in!"),
        el('p', { class: 'p-sub' }, 'Look for your name on the big screen.'),
        el('button', {
          class: 'ghost', onclick: function () {
            socket.emit('player:leave', {}, function () {
              draft.nickname = s.me.nickname; draft.avatar = s.me.avatar; draft.color = s.me.color; draft.pin = s.pin;
              forget();
              profileView();
            });
          }
        }, 'Change my name or avatar')));
    } else if (s.phase === 'getready') {
      if (s.question.double) Sound.double(); else Sound.question();
      show(center(
        el('span', { class: 'tag', text: 'Question ' + (s.qIndex + 1) + ' of ' + s.total }),
        s.question.double && el('span', { class: 'double-banner', style: 'font-size:1.5em' }, 'Double points!'),
        el('p', { class: 'p-qtext', style: 'font-size:1.45em', text: s.question.text }),
        MB.pictureEl(s.question.image),
        el('p', { class: 'p-sub' }, 'Get ready', dots())));
    } else if (s.phase === 'question') {
      if (answered) lockedView(s.answered);
      else questionView(s);
    } else if (s.phase === 'reveal' || s.phase === 'scoreboard') {
      resultView(s);
    } else if (s.phase === 'podium') {
      finalView(s);
    }
  }

  // ---------- connection ----------

  socket.on('player:state', function (s) { if (session) render(s); });
  socket.on('player:kicked', function () {
    forget();
    messageView('x', 'You were removed', 'The host removed you from this game.', false);
  });
  socket.on('player:replaced', function () {
    session = null;
    setMe(null);
    messageView('info', 'Playing in another tab', 'This game is now open somewhere else on your device.', false);
  });
  socket.on('game:closed', function () {
    if (state && state.phase === 'podium' && state.final) { store.remove('player'); session = null; return; }
    forget();
    messageView('check', 'Game over', 'The host has closed this game.');
  });
  var wasOffline = false;
  socket.on('connect', function () {
    offline.hidden = true;
    if (wasOffline) toast("You're back online.", 'good', 2200);
    wasOffline = false;
    if (session) rejoin();
  });
  socket.on('disconnect', function () { offline.hidden = false; wasOffline = true; });

  var fromLink = (new URLSearchParams(location.search).get('pin') || '').replace(/\D/g, '');
  if (fromLink.length === 6) {
    if (session && session.pin !== fromLink) forget();
    draft.pin = fromLink;
    history.replaceState(null, '', location.pathname);
  }
  if (!session) pinView();
  else show(center(el('div', { class: 'spinner' }), el('p', { class: 'p-sub' }, 'Getting you back in', dots())));
})();
