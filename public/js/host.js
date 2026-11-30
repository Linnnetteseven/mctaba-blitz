/* The host screen: load questions, then run the game on the big screen. */
(function () {
  'use strict';

  var el = MB.el, store = MB.store, Sound = MB.Sound, Quiz = MBQuiz, icon = MB.icon, toast = MB.toast, ask = MB.dialog;
  var socket = io();
  var app = document.getElementById('app');
  var joinLine = document.getElementById('joinline');
  var playersBtn = document.getElementById('playersBtn');
  var muteBtn = document.getElementById('muteBtn');
  var musicBtn = document.getElementById('musicBtn');
  var fullBtn = document.getElementById('fullBtn');
  var endBtn = document.getElementById('endBtn');
  document.getElementById('brand').innerHTML = MB.BOLT + ' <span class="brand-first">Mctaba </span><b>Blitz</b>';
  fullBtn.innerHTML = icon('expand') + '<span class="lbl">Full screen</span>';
  endBtn.innerHTML = icon('x') + '<span class="end-lbl">End game</span>';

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
        time_limit: Number(q.time_limit) || 20,
        double: q.double === true,
        image: typeof q.image === 'string' ? q.image : ''
      };
    });
  }
  function saveQuiz() { store.set('quiz', quiz); }
  function show(node) {
    app.textContent = '';
    app.appendChild(node);
  }
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; cancelAnimationFrame(raf); }
  function send(event, data, done) {
    socket.emit(event, data || {}, function (res) {
      if (res && res.error) { Sound.oops(); toast(res.error, 'bad'); }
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
  function ic(name, text) { return [el('span', { class: 'ico-wrap', html: icon(name) }), text]; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // =====================================================================
  // Pictures the host adds from their computer. They are kept in this
  // browser (IndexedDB) so a refresh does not lose them, and are sent to the
  // game server only when a lobby opens.
  // =====================================================================

  var Pics = (function () {
    var mem = {}, urls = {}, opening = null;
    function open() {
      if (!opening) {
        opening = new Promise(function (resolve) {
          try {
            var req = indexedDB.open('mctabaBlitz', 1);
            req.onupgradeneeded = function () { req.result.createObjectStore('images'); };
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () { resolve(null); };
          } catch (e) { resolve(null); }
        });
      }
      return opening;
    }
    function run(mode, work) {
      return open().then(function (db) {
        if (!db) return;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction('images', mode);
            work(tx.objectStore('images'));
            tx.oncomplete = tx.onerror = tx.onabort = function () { resolve(); };
          } catch (e) { resolve(); }
        });
      });
    }
    return {
      load: function () {
        return run('readonly', function (os) {
          os.openCursor().onsuccess = function (e) {
            var c = e.target.result;
            if (c) { mem[c.key] = c.value; c.continue(); }
          };
        });
      },
      put: function (blob, name) {
        var id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        mem[id] = { blob: blob, name: name || '' };
        run('readwrite', function (os) { os.put(mem[id], id); });
        return id;
      },
      get: function (id) { return mem[id] || null; },
      url: function (id) {
        if (!mem[id]) return '';
        return urls[id] || (urls[id] = URL.createObjectURL(mem[id].blob));
      },
      findByName: function (name) {
        name = String(name).toLowerCase();
        return Object.keys(mem).filter(function (id) { return mem[id].name.toLowerCase() === name; })[0] || null;
      },
      keepOnly: function (ids) {
        Object.keys(mem).forEach(function (id) {
          if (ids.indexOf(id) !== -1) return;
          if (urls[id]) { URL.revokeObjectURL(urls[id]); delete urls[id]; }
          delete mem[id];
          run('readwrite', function (os) { os.delete(id); });
        });
      }
    };
  })();

  var MAX_PIC = 4 * 1024 * 1024;
  // Photos are shrunk so they load fast on phones. GIFs are left alone so
  // they keep moving.
  function preparePicture(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return reject(new Error('"' + file.name + '" is not a PNG, JPG, GIF or WebP picture.'));
      if (file.type === 'image/gif' || file.size <= 350 * 1024) {
        return file.size <= MAX_PIC ? resolve(file) : reject(new Error('"' + file.name + '" is too big. GIFs can be 4 MB at most.'));
      }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) {
          if (!blob || blob.size > MAX_PIC) reject(new Error('"' + file.name + '" is too big.'));
          else resolve(blob);
        }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('"' + file.name + '" could not be opened as a picture.')); };
      img.src = url;
    });
  }

  function previewSrc(q) {
    var v = q.image || '';
    if (v.indexOf('local:') === 0) return Pics.url(v.slice(6));
    if (/^https:\/\//.test(v) || v.indexOf('/samples/') === 0) return v;
    return '';
  }
  // Matches pictures named in the CSV ("cat.gif") with files already added.
  function linkPictures() {
    var matched = 0;
    quiz.forEach(function (q) {
      if (q.image.indexOf('file:') !== 0) return;
      var id = Pics.findByName(q.image.slice(5));
      if (id) { q.image = 'local:' + id; matched++; }
    });
    quiz.forEach(function (q) {
      if (q.image.indexOf('local:') === 0 && !Pics.get(q.image.slice(6))) q.image = '';
    });
    return matched;
  }
  function usedPictures() {
    return quiz.filter(function (q) { return q.image.indexOf('local:') === 0; }).map(function (q) { return q.image.slice(6); });
  }
  function dataUrlToBlob(dataUrl) { return fetch(dataUrl).then(function (r) { return r.blob(); }); }
  function blobToDataUrl(blob) {
    return new Promise(function (resolve) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { resolve(''); };
      r.readAsDataURL(blob);
    });
  }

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
      return toast("We couldn't read " + label + '. ' + (e.name === 'SyntaxError' ? 'The JSON is not valid.' : e.message), 'bad');
    }
    if (!list.length) return toast('No questions were found in ' + label + '. Check it has a header row and at least one question.', 'bad');
    var go = function () {
      // Pictures stored inside a JSON file move into this browser's storage.
      var jobs = list.map(function (q) {
        if (q.image.indexOf('data:image/') !== 0) return null;
        return dataUrlToBlob(q.image).then(function (blob) { q.image = 'local:' + Pics.put(blob, ''); }, function () { q.image = ''; });
      });
      Promise.all(jobs).then(function () {
        quiz = list;
        editing = -1;
        linkPictures();
        Pics.keepOnly(usedPictures().concat(waitingNames().map(Pics.findByName).filter(Boolean)));
        saveQuiz();
        setupView();
        Sound.done();
        toast('Loaded ' + plural(list.length, 'question', 'questions') + ' from ' + label + '.', 'good');
      });
    };
    if (!quiz.length) return go();
    ask({
      title: 'Replace your questions?',
      text: 'You have ' + plural(quiz.length, 'question', 'questions') + ' loaded. Loading ' + label + ' replaces them with ' + plural(list.length, 'new question', 'new questions') + '.',
      yes: 'Replace', no: 'Keep mine'
    }).then(function (ok) { if (ok) go(); });
  }
  function waitingNames() {
    return quiz.filter(function (q) { return q.image.indexOf('file:') === 0; }).map(function (q) { return q.image.slice(5); });
  }

  // One or many files: a question file, pictures, or both together.
  function loadFiles(files) {
    files = Array.prototype.slice.call(files || []);
    if (!files.length) return;
    var pictures = files.filter(function (f) { return /^image\//.test(f.type); });
    var sheets = files.filter(function (f) { return !/^image\//.test(f.type); });
    var added = 0;
    Promise.all(pictures.map(function (f) {
      return preparePicture(f).then(function (blob) { Pics.put(blob, f.name); added++; }, function (e) { toast(e.message, 'bad'); });
    })).then(function () {
      if (sheets.length > 1) toast('Only one question file can be loaded at a time. Using ' + sheets[0].name + '.', 'info');
      var sheet = sheets[0];
      if (!sheet) {
        var matched = linkPictures();
        saveQuiz();
        setupView();
        if (added) toast('Added ' + plural(added, 'picture', 'pictures') + '. ' + (matched ? plural(matched, 'question now has', 'questions now have') + ' a picture.' : 'Name them in the image column of your CSV to use them.'), matched ? 'good' : 'info');
        return;
      }
      if (sheet.size > 8 * 1024 * 1024) return toast('That file is too big to be a question file.', 'bad');
      var reader = new FileReader();
      reader.onload = function () { loadText(String(reader.result), sheet.name); };
      reader.onerror = function () { toast("We couldn't open that file.", 'bad'); };
      reader.readAsText(sheet);
    });
  }

  function loadSample(file, label) {
    fetch('/samples/' + file).then(function (r) { return r.text(); })
      .then(function (t) { loadText(t, label); })
      .catch(function () { toast("Couldn't load the sample quiz.", 'bad'); });
  }

  function problemList(q) {
    var v = Quiz.validate(q);
    var ul = el('ul', { class: 'problems' });
    v.errors.forEach(function (t) { ul.appendChild(el('li', { class: 'err' }, ic('alert', t))); });
    v.warnings.forEach(function (t) {
      ul.appendChild(el('li', { class: 'wrn' }, ic('info', /picture/.test(t) ? t + ' The question will play without it.' : t + ' It may be hard to read on screen.')));
    });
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
    var n = i + 1;
    var tools = el('div', { class: 'qtools' },
      el('button', { class: 'icon-btn', title: 'Move up', 'aria-label': 'Move question ' + n + ' up', disabled: i === 0, html: icon('up'), onclick: function () { move(i - 1); } }),
      el('button', { class: 'icon-btn', title: 'Move down', 'aria-label': 'Move question ' + n + ' down', disabled: i === quiz.length - 1, html: icon('down'), onclick: function () { move(i + 1); } }),
      el('button', { class: 'ghost', 'aria-label': (editing === i ? 'Finish editing question ' : 'Edit question ') + n, onclick: function () { editing = editing === i ? -1 : i; setupView(); } },
        editing === i ? ic('check', 'Done') : ic('edit', 'Edit')),
      el('button', {
        class: 'icon-btn danger', title: 'Delete', 'aria-label': 'Delete question ' + n, html: icon('trash'),
        onclick: function () {
          ask({ title: 'Delete question ' + n + '?', text: q.question.trim() || 'This question is empty.', yes: 'Delete', danger: true }).then(function (ok) {
            if (!ok) return;
            quiz.splice(quiz.indexOf(q), 1);
            editing = -1;
            saveQuiz();
            setupView();
          });
        }
      }));

    var title = el('h3', { class: q.question.trim() ? '' : 'empty', text: q.question.trim() || 'No question text yet' });
    card.appendChild(el('div', { class: 'qcard-head' }, el('span', { class: 'qnum', text: String(n) }), title, tools));

    if (editing !== i) {
      var chips = el('div', { class: 'chips' });
      var last = q.answers.map(function (a) { return a.trim() !== ''; }).lastIndexOf(true);
      q.answers.forEach(function (a, k) {
        if (k > Math.max(last, 1)) return;
        if (!a.trim()) return chips.appendChild(el('div', { class: 'chip missing', text: 'Answer ' + Quiz.LETTERS[k] + ' is missing' }));
        chips.appendChild(el('div', { class: 'chip t' + k + (q.correct === k ? ' correct' : '') },
          el('span', { html: MB.shapeSVG(k) }), el('span', { text: a }),
          q.correct === k && el('span', { class: 'tick' }, ic('check', 'correct'))));
      });
      var src = previewSrc(q);
      var thumb = src ? el('img', { class: 'thumb', src: src, alt: 'Picture for question ' + n, referrerpolicy: 'no-referrer', loading: 'lazy' })
        : q.image.indexOf('file:') === 0 ? el('div', { class: 'thumb missing', text: 'Waiting for ' + q.image.slice(5) }) : null;
      card.appendChild(el('div', { class: 'qbody' }, thumb, chips));
      card.appendChild(el('div', { class: 'qmeta' },
        el('span', {}, ic('clock', q.time_limit + ' seconds')),
        q.double && el('span', { class: 'tag double' }, '2× Double points')));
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
    q.answers.forEach(function (a, k) {
      var input = el('input', { class: 'field', value: a, placeholder: 'Answer ' + Quiz.LETTERS[k] + (k > 1 ? ' (optional)' : ''), 'aria-label': 'Answer ' + Quiz.LETTERS[k], maxlength: '150',
        oninput: function () { q.answers[k] = input.value; changed(); } });
      var radio = el('input', { type: 'radio', name: 'correct' + i, 'aria-label': 'Answer ' + Quiz.LETTERS[k] + ' is correct', checked: q.correct === k,
        onchange: function () { q.correct = k; changed(); } });
      form.appendChild(el('div', { class: 'arow' }, radio, el('span', { class: 'chip t' + k, html: MB.shapeSVG(k) }), input, counted(input, Quiz.MAX_ANSWER)));
    });

    var time = el('input', { class: 'field time', type: 'number', min: '5', max: '300', value: String(q.time_limit), id: 'time' + i,
      oninput: function () { q.time_limit = parseInt(time.value, 10) || 0; changed(); } });
    var dbl = el('input', { type: 'checkbox', checked: q.double, onchange: function () { q.double = dbl.checked; changed(); } });
    form.appendChild(el('div', { class: 'arow' },
      el('label', { for: 'time' + i, class: 'small' }, 'Seconds to answer'), time,
      el('label', { class: 'switch', style: 'margin-left:.6em' }, dbl, 'Double points')));

    // Picture: upload a file or paste a link.
    var picFile = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true,
      onchange: function () {
        var f = picFile.files[0];
        if (!f) return;
        preparePicture(f).then(function (blob) {
          q.image = 'local:' + Pics.put(blob, f.name);
          saveQuiz();
          setupView();
        }, function (e) { toast(e.message, 'bad'); });
      } });
    var isLink = /^https?:\/\//.test(q.image) || q.image.indexOf('/samples/') === 0;
    var link = el('input', { class: 'field', value: isLink ? q.image : '', placeholder: 'or paste a picture link (https://...)', 'aria-label': 'Picture link', maxlength: '600', inputmode: 'url',
      onchange: function () { q.image = link.value.trim(); saveQuiz(); setupView(); } });
    var src2 = previewSrc(q);
    form.appendChild(el('div', { class: 'arow pic-row' },
      src2 && el('img', { class: 'thumb', src: src2, alt: '', referrerpolicy: 'no-referrer' }),
      el('button', { class: 'ghost', type: 'button', onclick: function () { picFile.click(); } }, ic('image', q.image ? 'Change picture' : 'Add a picture or GIF')),
      picFile, link,
      q.image && el('button', { class: 'icon-btn danger', type: 'button', title: 'Remove picture', 'aria-label': 'Remove picture', html: icon('trash'),
        onclick: function () { q.image = ''; saveQuiz(); setupView(); } })));
    card.appendChild(form);
    card.appendChild(problems);
    return card;
  }

  function setupView() {
    viewKey = 'setup';
    state = null;
    clearTimers();
    Sound.music(null);
    joinLine.hidden = playersBtn.hidden = endBtn.hidden = true;

    var fileInput = el('input', { type: 'file', multiple: true, accept: '.csv,.json,.txt,text/csv,application/json,image/png,image/jpeg,image/gif,image/webp', hidden: true,
      onchange: function () { loadFiles(fileInput.files); fileInput.value = ''; } });
    var drop = el('div', { class: 'drop',
      ondragover: function (e) { e.preventDefault(); drop.classList.add('over'); },
      ondragleave: function () { drop.classList.remove('over'); },
      ondrop: function (e) { e.preventDefault(); drop.classList.remove('over'); loadFiles(e.dataTransfer.files); } },
      el('div', { class: 'big-ico', html: icon('upload') }),
      el('div', { class: 'head', style: 'font-size:1.3em' }, 'Upload a question file'),
      el('div', { class: 'small' }, 'A .csv or .json file. Add any pictures it names at the same time, or drag everything here.'),
      el('button', { class: 'btn', onclick: function () { fileInput.click(); } }, 'Choose files'), fileInput);

    var paste = el('textarea', { class: 'field', 'aria-label': 'Paste CSV text', placeholder: 'question,answer_a,answer_b,answer_c,answer_d,correct,time_limit,double,image\nWhat is iteration?,Doing everything at once,"Improving in rounds, one change at a time",Starting again from zero,Copying a friend,B,20,,' });
    var pasteBox = el('div', { class: 'card', style: 'display:flex;flex-direction:column;gap:.6em' },
      el('div', { class: 'head', style: 'font-size:1.3em' }, 'Or paste CSV text'),
      paste,
      el('div', { class: 'row' },
        el('button', { class: 'btn light', onclick: function () {
          if (!paste.value.trim()) return toast('Paste some CSV text first.', 'info');
          loadText(paste.value, 'the pasted text');
        } }, 'Use this text'),
        el('span', { class: 'small' }, 'Rows copied straight from Google Sheets work too.')));

    var samples = el('div', { class: 'sample-box' },
      el('div', { class: 'group' },
        el('span', { class: 'small' }, 'Try a sample:'),
        el('button', { class: 'ghost', onclick: function () { loadSample('internet-memes-quiz.csv', 'the internet memes quiz'); } }, 'Internet memes (11)'),
        el('button', { class: 'ghost', onclick: function () { loadSample('meme-quiz.csv', 'the animal memes quiz'); } }, 'Animal memes and GIFs (10)'),
        el('button', { class: 'ghost', onclick: function () { loadSample('general-knowledge-quiz.csv', 'the general knowledge quiz'); } }, 'General knowledge (10)'),
        el('button', { class: 'ghost', onclick: function () { loadSample('mctaba-blitz-questions.csv', 'the bootcamp quiz'); } }, 'Bootcamp Days 15 to 21 (15)')),
      el('div', { class: 'group' },
        el('span', { class: 'small' }, 'Download:'),
        el('a', { class: 'ghost', href: '/samples/mctaba-blitz-template.csv', download: true }, ic('download', 'Blank CSV template')),
        el('a', { class: 'ghost', href: '/samples/general-knowledge-quiz.csv', download: true }, ic('download', 'Sample CSV')),
        el('a', { class: 'ghost', href: '/samples/general-knowledge-quiz.json', download: true }, ic('download', 'Sample JSON'))));

    var summary = el('div', {});
    var openBtn = el('button', { class: 'btn big', onclick: openLobby }, 'Open the lobby', el('span', { class: 'ico-wrap', html: icon('right') }));
    var refreshSummary = function () {
      var c = problemCount();
      summary.textContent = '';
      if (!quiz.length) { openBtn.disabled = true; return; }
      openBtn.disabled = c.errors > 0;
      var count = plural(quiz.length, 'question', 'questions');
      summary.appendChild(c.errors
        ? el('div', { class: 'notice bad' }, ic('alert', count + '. ' + c.errors + (c.errors === 1 ? ' has a problem' : ' have problems') + ' to fix before you can start (marked in red).'))
        : c.warnings
          ? el('div', { class: 'notice warn' }, ic('info', count + ', ready to play. ' + c.warnings + (c.warnings === 1 ? ' has' : ' have') + ' something to check (marked in yellow).'))
          : el('div', { class: 'notice good' }, ic('check', count + ', no problems. Ready to play.')));
    };
    refreshSummary();

    var list = el('div', { class: 'qlist' });
    quiz.forEach(function (q, i) { list.appendChild(questionCard(q, i, refreshSummary)); });

    var streak = el('input', { type: 'checkbox', checked: streakBonus, onchange: function () { streakBonus = streak.checked; store.set('streak', streakBonus); } });

    show(el('div', { class: 'setup view' },
      el('h1', {}, 'Load questions'),
      el('p', { class: 'lead' }, 'Upload a file and the game builds itself. Check the preview, fix anything in red, then open the lobby.'),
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
        } }, ic('plus', 'Add a question'))),
      el('div', { class: 'sticky-bar' },
        el('div', { class: 'row' },
          el('label', { class: 'switch' }, streak, 'Streak bonus: +100 from the 3rd correct answer in a row'),
          el('button', { class: 'ghost', disabled: !quiz.length, onclick: downloadJson }, ic('download', 'Download as JSON')),
          el('button', { class: 'ghost danger', disabled: !quiz.length, onclick: function () {
            ask({ title: 'Clear all questions?', text: 'This removes all ' + plural(quiz.length, 'question', 'questions') + ' and their pictures from this browser.', yes: 'Clear', danger: true }).then(function (ok) {
              if (!ok) return;
              quiz = []; editing = -1; Pics.keepOnly([]); saveQuiz(); setupView();
            });
          } }, 'Clear')),
        openBtn)));
  }

  // The downloaded JSON carries uploaded pictures inside it, so it works on another computer.
  function downloadJson() {
    var out = Quiz.toGame(quiz);
    Promise.all(out.map(function (q) {
      if (!q.image) return null;
      if (q.image.indexOf('file:') === 0) { q.image = q.image.slice(5); return null; }
      if (q.image.indexOf('local:') !== 0) return null;
      var pic = Pics.get(q.image.slice(6));
      if (!pic) { delete q.image; return null; }
      return blobToDataUrl(pic.blob).then(function (data) { if (data) q.image = data; else delete q.image; });
    })).then(function () {
      download('mctaba-blitz-questions.json', JSON.stringify(out, null, 2) + '\n', 'application/json');
      toast('Quiz downloaded as JSON.', 'good');
    });
  }

  function openLobby() {
    Sound.unlock();
    if (problemCount().errors || !quiz.length) return;
    var uploads = [];
    var payload = Quiz.toGame(quiz).map(function (q, i) {
      var v = q.image || '';
      if (v.indexOf('local:') === 0) {
        var pic = Pics.get(v.slice(6));
        if (pic) { uploads.push({ index: i, blob: pic.blob }); q.image = 'upload'; } else delete q.image;
      } else if (v.indexOf('file:') === 0) delete q.image;
      return q;
    });
    send('host:create', { questions: payload, streakBonus: streakBonus }, function (res) {
      if (!res.ok) return;
      session = { pin: res.pin, hostKey: res.hostKey };
      store.set('host', session);
      showResults = false;
      crowd = {};
      viewKey = '';
      render(res.state);
      if (!uploads.length) return;
      // Send the pictures while players are joining. Start waits for them.
      var note = toast('Sending pictures: 0 of ' + uploads.length, 'info', 600000);
      var done = 0, failed = 0;
      var startBtn = document.getElementById('startBtn');
      uploading = true;
      if (startBtn) startBtn.disabled = true;
      uploads.reduce(function (chain, up) {
        return chain.then(function () {
          return fetch('/api/games/' + session.pin + '/images/' + up.index, {
            method: 'PUT', body: up.blob, headers: { 'x-host-key': session.hostKey, 'content-type': 'application/octet-stream' }
          }).then(function (r) { if (!r.ok) failed++; }, function () { failed++; })
            .then(function () { done++; note.update('Sending pictures: ' + done + ' of ' + uploads.length); });
        });
      }, Promise.resolve()).then(function () {
        uploading = false;
        note.close();
        toast(failed ? plural(failed, 'picture', 'pictures') + " couldn't be sent. Those questions will play without one." : 'All ' + plural(uploads.length, 'picture is', 'pictures are') + ' ready.', failed ? 'bad' : 'good');
        if (state && state.phase === 'lobby') lobbyUpdate(state, true);
      });
    });
  }
  var uploading = false;

  // =====================================================================
  // The game
  // =====================================================================

  function joinUrl() { return location.origin + '/?pin=' + state.pin; }
  function view(cls) {
    var node = el('div', { class: 'view ' + cls });
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) {
      [].concat(arguments[i]).forEach(function (kid) { if (kid) node.appendChild(kid); });
    }
    return node;
  }

  function lobbyView(s) {
    var grid = el('div', { class: 'crowd', id: 'crowd' });
    var streak = el('input', { type: 'checkbox', checked: s.streakBonus, id: 'streakToggle',
      onchange: function () { streakBonus = streak.checked; store.set('streak', streakBonus); send('host:streak', { on: streak.checked }); } });
    show(view('lobby',
      isLocal() && el('div', { class: 'notice warn' }, ic('info', 'This address only works on this laptop. For students at home, open this host screen through your tunnel or deployed link (see the README), so the join link and QR code point to it.')),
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
            if (!s.players.length) return leaveGame();
            ask({ title: 'Go back to the questions?', text: 'This closes the lobby. Players will need to join again with a new PIN.', yes: 'Close lobby', danger: true })
              .then(function (ok) { if (ok) leaveGame(); });
          } }, ic('left', 'Edit questions')),
          el('label', { class: 'switch' }, streak, 'Streak bonus'),
          el('button', { class: 'btn big', id: 'startBtn', onclick: function () { Sound.unlock(); send('host:start'); } }, 'Start', el('span', { class: 'ico-wrap', html: icon('play') })))),
      grid));
    crowd = {};
    lobbyUpdate(s, true);
  }

  function lobbyUpdate(s, quiet) {
    var grid = document.getElementById('crowd');
    if (!grid) return;
    var seen = {};
    s.players.forEach(function (p) {
      seen[p.id] = true;
      if (!crowd[p.id]) {
        crowd[p.id] = el('div', { class: 'person arrive' },
          MB.avatarEl(p.avatar, p.color),
          el('div', { class: 'name', text: p.nickname }),
          el('button', { class: 'kick', title: 'Remove ' + p.nickname, 'aria-label': 'Remove ' + p.nickname, html: icon('x'),
            onclick: function () { kick(p); } }));
        grid.appendChild(crowd[p.id]);
        if (!quiet) Sound.join();
      }
      crowd[p.id].classList.toggle('away', !p.connected);
    });
    Object.keys(crowd).forEach(function (id) {
      if (!seen[id]) { crowd[id].remove(); delete crowd[id]; }
    });
    var empty = grid.querySelector('.empty');
    if (!s.players.length && !empty) {
      grid.appendChild(el('div', { class: 'empty' }, 'Waiting for players to join',
        el('span', { class: 'waiting-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'))));
    }
    if (s.players.length && empty) empty.remove();
    var count = document.getElementById('count');
    count.textContent = '';
    count.appendChild(el('b', { text: String(s.players.length) }));
    count.appendChild(document.createTextNode(s.players.length === 1 ? ' player' : ' players'));
    document.getElementById('startBtn').disabled = !s.players.length || uploading;
    document.getElementById('streakToggle').checked = s.streakBonus;
  }

  function kick(p) {
    ask({ title: 'Remove ' + p.nickname + '?', text: 'They leave the game and that nickname cannot rejoin it.', yes: 'Remove', danger: true }).then(function (ok) {
      if (ok) send('host:kick', { playerId: p.id }, function (res) { if (res.ok) { Sound.leave(); toast(p.nickname + ' was removed.', 'info'); } });
    });
  }

  function tilesEl(s, reveal) {
    var tiles = el('div', { class: 'tiles' });
    var long = s.question.answers.some(function (a) { return a.length > 45; });
    s.question.answers.forEach(function (text, i) {
      var right = reveal && reveal.correct === i;
      tiles.appendChild(el('div', { class: 'tile t' + i + (long ? ' long' : '') + (reveal ? (right ? ' right' : ' dim') : '') },
        el('span', { html: MB.shapeSVG(i) }), el('span', { class: 'tile-text', text: text }),
        right && el('span', { class: 'mark', 'aria-label': 'Correct answer', html: icon('check') })));
    });
    return tiles;
  }
  function qHeader(s) {
    return [
      el('div', { class: 'q-meta' },
        el('span', { class: 'left' },
          el('span', { text: 'Question ' + (s.qIndex + 1) + ' of ' + s.total }),
          s.question.double && el('span', { class: 'tag double' }, '2× Double points')),
        el('span', { text: s.question.timeLimit + ' seconds' })),
      el('div', { class: 'q-text' + (s.question.text.length > 80 ? ' long' : ''), text: s.question.text })
    ];
  }
  function qClass(s) { return 'qview' + (s.question.image ? ' has-pic' : ''); }

  function getReadyView(s) {
    show(view(qClass(s), qHeader(s),
      el('div', { class: 'q-mid' },
        el('div', { class: 'get-ready' },
          s.question.double && el('div', { class: 'double-banner' }, 'Double points!'),
          MB.pictureEl(s.question.image),
          el('div', { class: 'word' }, 'Get ready', el('span', { class: 'waiting-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')))))));
    if (s.question.double) Sound.double(); else Sound.question();
  }

  var RING = 2 * Math.PI * 45;
  function questionView(s) {
    lastSecond = -1;
    show(view(qClass(s), qHeader(s),
      el('div', { class: 'q-mid' },
        el('div', { class: 'ring', id: 'ring', html:
          '<svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="45"/>' +
          '<circle class="fill" id="ringFill" cx="50" cy="50" r="45" stroke-dasharray="' + RING.toFixed(2) + '"/></svg>' +
          '<div class="num" id="ringNum" aria-live="off"></div>' }),
        MB.pictureEl(s.question.image),
        el('div', { class: 'answers-in' }, el('b', { id: 'answersIn', text: String(s.answersIn) }), el('span', { id: 'answersOf' }))),
      tilesEl(s),
      el('div', { class: 'h-actions' },
        el('button', { class: 'ghost', onclick: function () { send('host:next'); } }, ic('skip', 'Skip the timer')))));
    answersUpdate(s.answersIn, s.players.length);
    tick();
  }
  function answersUpdate(n, total) {
    var a = document.getElementById('answersIn'), of = document.getElementById('answersOf');
    if (!a) return;
    if (a.textContent !== String(n)) { a.textContent = String(n); Sound.answer(); }
    of.textContent = 'of ' + total + (total === 1 ? ' answer' : ' answers') + ' in';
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
      var num = document.getElementById('ringNum');
      num.textContent = String(second);
      var hurry = second <= 5 && second > 0;
      document.getElementById('ring').classList.toggle('hurry', hurry);
      Sound.hurry(hurry);
      if (hurry) {
        // One small beat per second in the last five seconds.
        num.classList.remove('beat');
        void num.offsetWidth;
        num.classList.add('beat');
        Sound.tick(second <= 2);
      }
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
        el('div', { class: 'bar-count' }, right && el('span', { class: 'ico-wrap', html: icon('check') }), String(n)),
        fill,
        el('div', { class: 'bar-base tile t' + i, html: MB.shapeSVG(i) })));
      later(function () { fill.style.height = ((n / most) * 5).toFixed(2) + 'em'; }, 80);
    });
    var gotIt = s.reveal.counts[s.reveal.correct];
    show(view(qClass(s), qHeader(s),
      el('div', { class: 'q-mid' }, MB.pictureEl(s.question.image), bars),
      tilesEl(s, s.reveal),
      el('div', { class: 'h-actions' },
        el('span', { class: 'small', text: gotIt + ' of ' + s.players.length + ' got it right' }),
        el('button', { class: 'btn big', onclick: function () { send('host:next'); } },
          last ? 'Show the podium' : 'Scoreboard', el('span', { class: 'ico-wrap', html: icon(last ? 'trophy' : 'right') })))));
    later(function () { Sound.reveal(); Sound.rise(); }, 700);
  }

  function scoreboardView(s) {
    var ROW = window.matchMedia('(max-width: 700px)').matches ? 4.2 : 5.2;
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
    show(view('board',
      el('h1', {}, 'Scoreboard'),
      rows,
      el('div', { class: 'h-actions' },
        el('span', { class: 'small', text: 'Next up: question ' + (s.qIndex + 2) + ' of ' + s.total }),
        el('button', { class: 'btn big', onclick: function () { send('host:next'); } }, 'Next question', el('span', { class: 'ico-wrap', html: icon('right') })))));
    Sound.board();

    later(function () {
      items.forEach(function (it) { it.gain.style.visibility = 'visible'; it.gain.classList.add('scale-in'); });
    }, 450);
    later(function () {
      var start = Date.now();
      if (items.some(function (it) { return it.r.rank !== it.r.prevRank; })) Sound.whoosh();
      Sound.count();
      items.forEach(function (it) {
        var to = it.r.rank <= 5 ? it.r.rank - 1 : 5;
        it.node.style.transform = 'translateY(' + to * ROW + 'em)';
        it.node.style.opacity = to < 5 ? 1 : 0;
        it.node.classList.toggle('first', it.r.rank === 1);
        it.place.textContent = String(it.r.rank);
      });
      (function count() {
        var k = Math.min(1, (Date.now() - start) / 800);
        var eased = 1 - Math.pow(1 - k, 3);
        items.forEach(function (it) { it.score.textContent = String(Math.round(it.r.prevScore + (it.r.score - it.r.prevScore) * eased)); });
        if (k < 1) raf = requestAnimationFrame(count);
      })();
    }, 1400);
  }

  function rankingEl(players) {
    var list = el('div', { class: 'ranking enter' });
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
    var after = el('div', { class: 'after-podium' });
    var skip = el('button', { class: 'ghost', onclick: function () { clearTimers(); finish(); } }, ic('skip', 'Skip the animation'));
    show(view('podium-view',
      el('h1', {}, 'The Mctaba Blitz podium'),
      el('div', { class: 'podium' }, stand(2), stand(1), stand(3)),
      after, skip));

    var up = function (n) { var node = document.getElementById('stand' + n); if (node) node.classList.add('up'); };
    function finish() {
      [1, 2, 3].forEach(up);
      skip.remove();
      if (after.firstChild) return;
      after.appendChild(el('div', { class: 'row' },
        el('button', { class: 'btn big', onclick: function () { showResults = true; viewKey = ''; render(state); } }, 'See the results', el('span', { class: 'ico-wrap', html: icon('right') }))));
      after.appendChild(el('h2', {}, 'Everyone who played'));
      after.appendChild(rankingEl(players));
      Sound.music('lobby');
    }
    if (s.podiumElapsedMs > 9000) return finish();

    later(function () { Sound.drum(); }, 300);
    later(function () { up(3); Sound.step(0); }, 1300);
    later(function () { Sound.drum(); }, 2900);
    later(function () { up(2); Sound.step(1); }, 3900);
    later(function () { Sound.drum(); }, 5500);
    later(function () { up(1); Sound.fanfare(); MB.confetti(7000); }, 6500);
    later(finish, 9000);
  }

  function resultsView(s) {
    var res = s.results;
    var table = el('table', { class: 'res' });
    var head = el('tr', {}, el('th', {}, '#'), el('th', { style: 'text-align:left' }, 'Player'), el('th', {}, 'Score'), el('th', {}, 'Correct'));
    res.questions.forEach(function (q, i) {
      head.appendChild(el('th', { title: q.question }, 'Q' + (i + 1), q.double && el('span', { class: 'x2', title: 'Double points' }, '2×')));
    });
    table.appendChild(el('thead', {}, head));
    var body = el('tbody', {});
    var mark = function (m) {
      return m === 1 ? el('span', { class: 'mk y', title: 'Right', 'aria-label': 'Right', html: icon('check') })
        : m === 0 ? el('span', { class: 'mk n', title: 'Wrong', 'aria-label': 'Wrong', html: icon('x') })
          : el('span', { class: 'mk none', title: 'No answer', 'aria-label': 'No answer' }, '–');
    };
    res.players.forEach(function (p) {
      var tr = el('tr', {}, el('td', { text: String(p.rank) }),
        el('td', { class: 'who' }, el('div', { class: 'wrap' }, MB.avatarEl(p.avatar, p.color), el('span', { text: p.nickname }))),
        el('td', { text: String(p.score) }), el('td', { text: p.correctCount + '/' + res.questions.length }));
      p.marks.forEach(function (m) { tr.appendChild(el('td', {}, mark(m))); });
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

    show(view('results',
      el('div', { class: 'row between' },
        el('h1', {}, 'Results'),
        el('div', { class: 'row' },
          el('button', { class: 'ghost', onclick: function () { showResults = false; viewKey = ''; render(state); } }, ic('left', 'Podium')),
          el('button', { class: 'ghost', onclick: function () {
            ask({ title: 'Play again?', text: 'This starts a new game with the same questions. Download the results first if you want to keep them.', yes: 'New game' })
              .then(function (ok) { if (ok) { clearSession(); openLobby(); } });
          } }, ic('refresh', 'Play again')),
          el('button', { class: 'ghost', onclick: function () {
            ask({ title: 'Close this game?', text: 'You go back to the questions. Download the results first if you want to keep them.', yes: 'Close game', danger: true })
              .then(function (ok) { if (ok) leaveGame(); });
          } }, ic('edit', 'Edit questions')),
          el('button', { class: 'btn', onclick: function () {
            send('host:resultsCsv', {}, function (r) {
              if (!r.ok) return;
              var day = new Date().toISOString().slice(0, 10);
              download('mctaba-blitz-results-' + day + '.csv', String.fromCharCode(0xFEFF) + r.csv, 'text/csv;charset=utf-8');
              Sound.done();
              toast('Results saved to your downloads.', 'good');
            });
          } }, ic('download', 'Download results CSV')))),
      el('div', { class: 'table-wrap' }, table),
      el('div', { class: 'small legend' },
        el('span', {}, mark(1), 'right'), el('span', {}, mark(0), 'wrong'), el('span', {}, mark(null), 'no answer'),
        el('span', {}, 'Scores live only in this game. Download the CSV to keep them.')),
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
    playersBtn.innerHTML = icon('users');
    playersBtn.appendChild(document.createTextNode(String(s.players.length)));
    playersBtn.setAttribute('aria-label', 'Players: ' + s.players.length);
    if (document.getElementById('playersModal')) playersModal();

    var key = s.phase + ':' + s.qIndex + (showResults ? ':results' : '');
    if (key === viewKey) {
      if (s.phase === 'lobby') lobbyUpdate(s);
      if (s.phase === 'question') { answersUpdate(s.answersIn, s.players.length); tick(); }
      return;
    }
    var before = viewKey.split(':')[0];
    viewKey = key;
    clearTimers();
    window.scrollTo(0, 0);
    if (before === 'lobby' && s.phase === 'getready') Sound.go();
    if (before === 'question' && s.phase === 'reveal') {
      if (Date.now() >= deadline - 400) Sound.timeUp(); else Sound.allIn();
    }
    Sound.music(s.phase === 'getready' || s.phase === 'question' ? 'think'
      : s.phase === 'lobby' || s.phase === 'scoreboard' || (s.phase === 'podium' && (showResults || s.podiumElapsedMs > 9000)) ? 'lobby' : null);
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
    if (!state.players.length) list.appendChild(el('p', { class: 'small', style: 'color:#3D4A63' }, 'Nobody has joined yet.'));
    var close = function () { back.remove(); };
    var back = el('div', { class: 'modal-back', id: 'playersModal', style: old ? 'animation:none' : '', onclick: function (e) { if (e.target === back) close(); } },
      el('div', { class: 'modal', role: 'dialog', 'aria-label': 'Players', style: old ? 'animation:none' : '' },
        el('div', { class: 'row between' }, el('h2', { text: 'Players (' + state.players.length + ')' }), el('button', { class: 'ghost', onclick: close }, 'Close')),
        list));
    document.body.appendChild(back);
  }
  playersBtn.addEventListener('click', playersModal);

  // ---------- top bar ----------

  function paintMute() {
    muteBtn.innerHTML = icon(Sound.muted ? 'mute' : 'sound');
    muteBtn.appendChild(el('span', { class: 'lbl', text: Sound.muted ? 'Sound off' : 'Sound on' }));
    muteBtn.title = Sound.muted ? 'Sound is off' : 'Sound is on';
    muteBtn.setAttribute('aria-pressed', String(Sound.muted));
    musicBtn.innerHTML = icon(Sound.musicOff ? 'musicOff' : 'music');
    musicBtn.appendChild(el('span', { class: 'lbl', text: Sound.musicOff ? 'Music off' : 'Music on' }));
    musicBtn.title = Sound.musicOff ? 'Background music is off' : 'Background music is on';
    musicBtn.setAttribute('aria-pressed', String(Sound.musicOff));
    musicBtn.disabled = Sound.muted;
  }
  muteBtn.addEventListener('click', function () { Sound.setMuted(!Sound.muted); paintMute(); if (!Sound.muted) Sound.join(); });
  musicBtn.addEventListener('click', function () { Sound.unlock(); Sound.setMusicOff(!Sound.musicOff); paintMute(); });
  paintMute();
  // A soft click on every button, so the screen feels alive.
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('button, a.ghost')) Sound.click();
  }, true);
  fullBtn.addEventListener('click', function () {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
    else toast('Full screen is not available in this browser.', 'info');
  });
  endBtn.addEventListener('click', function () {
    ask({ title: 'End this game?', text: 'The game ends for everyone and you go back to the questions.', yes: 'End game', danger: true })
      .then(function (ok) { if (ok) leaveGame(); });
  });
  document.addEventListener('pointerdown', function () { Sound.unlock(); }, { once: true });

  function clearSession() { session = null; store.remove('host'); }
  function leaveGame() {
    socket.emit('host:close', {}, function () {});
    clearSession();
    showResults = false;
    uploading = false;
    setupView();
  }

  // ---------- connection ----------

  socket.on('host:state', function (s) { if (session && s.pin === session.pin) render(s); });
  socket.on('host:answers', function (d) { if (state && state.phase === 'question') { state.answersIn = d.answersIn; answersUpdate(d.answersIn, d.players); } });
  socket.on('game:closed', function () {
    if (!session) return;
    clearSession();
    setupView();
    toast('That game was closed.', 'info');
  });
  var lostNote = null;
  socket.on('disconnect', function () { if (session && !lostNote) lostNote = toast('Connection lost. Reconnecting...', 'bad', 600000); });
  socket.on('connect', function () {
    if (lostNote) { lostNote.close(); lostNote = null; toast('Back online.', 'good'); }
    if (!session) return;
    socket.emit('host:resume', session, function (res) {
      if (res && res.ok) { viewKey = ''; return render(res.state); }
      var had = !!state;
      clearSession();
      setupView();
      if (had) toast('The game server restarted, so that game was lost. Open a new lobby to play again.', 'bad', 9000);
    });
  });

  app.appendChild(el('div', { class: 'p-center' }, el('div', { class: 'spinner' })));
  Pics.load().then(function () {
    linkPictures();
    if (!session) setupView();
  });
})();
