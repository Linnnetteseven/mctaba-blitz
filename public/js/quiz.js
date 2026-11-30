/* Reading, checking and saving question files. Works in the browser and in Node (for the tests). */
(function (root) {
  'use strict';

  var MAX_QUESTION = 120;
  var MAX_ANSWER = 75;
  var LETTERS = ['A', 'B', 'C', 'D'];

  // A small CSV reader: handles quotes, commas inside quotes, "" escapes and
  // Windows line endings. Also accepts tabs (pasted from Google Sheets) and
  // semicolons (Excel in some countries).
  function parseCSV(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var firstLine = text.split(/\r?\n/)[0] || '';
    var count = function (ch) { return firstLine.split(ch).length - 1; };
    var delim = ',';
    if (count('\t') > count(delim)) delim = '\t';
    if (count(';') > count(delim)) delim = ';';

    var rows = [], row = [], cell = '', inQuotes = false, i = 0, c;
    while (i < text.length) {
      c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
        } else cell += c;
      } else if (c === '"' && cell === '') {
        inQuotes = true;
      } else if (c === delim) {
        row.push(cell); cell = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        rows.push(row); row = [];
      } else cell += c;
      i++;
    }
    row.push(cell);
    rows.push(row);
    return rows
      .map(function (r) { return r.map(function (v) { return v.trim(); }); })
      .filter(function (r) { return r.some(function (v) { return v !== ''; }); });
  }

  function parseCorrect(value, answers) {
    if (typeof value === 'number' && Number.isInteger(value)) return value >= 0 && value < 4 ? value : -1;
    var v = String(value == null ? '' : value).trim();
    if (!v) return -1;
    var letter = LETTERS.indexOf(v.toUpperCase());
    if (letter !== -1) return letter;
    if (/^[1-4]$/.test(v)) return Number(v) - 1;
    for (var i = 0; i < answers.length; i++) {
      if (answers[i] && answers[i].toLowerCase() === v.toLowerCase()) return i;
    }
    return -1;
  }

  function parseTime(value) {
    var n = parseInt(value, 10);
    return Number.isFinite(n) ? n : 20;
  }

  function parseDouble(value) {
    if (value === true || value === 2) return true;
    return /^(yes|y|true|1|2|x|2x|x2|double)$/i.test(String(value == null ? '' : value).trim());
  }

  // A picture is an https link, a file that ships with the game (/samples/...),
  // picture data inside a JSON file, or the name of a picture file the host
  // uploads next to the CSV (kept as "file:name" until that file arrives).
  function parseImage(value) {
    var v = String(value == null ? '' : value).trim();
    if (!v) return '';
    if (/^(https?:\/\/|data:image\/|\/samples\/|local:|file:)/i.test(v)) return v;
    return 'file:' + v.replace(/^.*[\\/]/, '');
  }

  function blank() {
    return { question: '', answers: ['', '', '', ''], correct: -1, time_limit: 20, double: false, image: '' };
  }

  function fromCSV(text) {
    var rows = parseCSV(text);
    if (!rows.length) return [];
    var cols = { question: 0, answer_a: 1, answer_b: 2, answer_c: 3, answer_d: 4, correct: 5, time_limit: 6, double: 7, image: 8 };
    var head = rows[0].map(function (h) { return h.toLowerCase().replace(/[\s-]+/g, '_'); });
    if (head.indexOf('question') !== -1) {
      Object.keys(cols).forEach(function (k) { cols[k] = head.indexOf(k); });
      rows = rows.slice(1);
    }
    var get = function (r, k) { return cols[k] >= 0 && r[cols[k]] != null ? r[cols[k]] : ''; };
    return rows.map(function (r) {
      var answers = [get(r, 'answer_a'), get(r, 'answer_b'), get(r, 'answer_c'), get(r, 'answer_d')];
      return {
        question: get(r, 'question'),
        answers: answers,
        correct: parseCorrect(get(r, 'correct'), answers),
        time_limit: parseTime(get(r, 'time_limit')),
        double: parseDouble(get(r, 'double')),
        image: parseImage(get(r, 'image'))
      };
    });
  }

  function fromJSON(text) {
    var data = JSON.parse(text);
    if (data && !Array.isArray(data) && Array.isArray(data.questions)) data = data.questions;
    if (!Array.isArray(data)) throw new Error('The JSON file must be a list of questions.');
    return data.map(function (item) {
      item = item || {};
      var answers = (Array.isArray(item.answers) ? item.answers : [])
        .slice(0, 4).map(function (a) { return String(a == null ? '' : a).trim(); });
      while (answers.length < 4) answers.push('');
      return {
        question: String(item.question == null ? '' : item.question).trim(),
        answers: answers,
        correct: parseCorrect(item.correct, answers),
        time_limit: parseTime(item.time_limit == null ? 20 : item.time_limit),
        double: parseDouble(item.double) || item.points === 2,
        image: parseImage(item.image)
      };
    });
  }

  // Works out the format from the content, so a mislabelled file still loads.
  function parse(text) {
    var t = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!t) return [];
    if (t[0] === '[' || t[0] === '{') return fromJSON(t);
    return fromCSV(t);
  }

  // Problems that stop the game ("errors") and things that will be hard to
  // read on screen ("warnings").
  function validate(q) {
    var errors = [], warnings = [];
    if (!q.question.trim()) errors.push('The question text is missing.');
    else if (q.question.trim().length > MAX_QUESTION) {
      warnings.push('The question is ' + q.question.trim().length + ' characters (over ' + MAX_QUESTION + ').');
    }
    var filled = q.answers.map(function (a) { return a.trim() !== ''; });
    var lastFilled = filled.lastIndexOf(true);
    if (lastFilled < 1) errors.push('It needs at least two answers (A and B).');
    for (var i = 0; i < lastFilled; i++) {
      if (!filled[i]) errors.push('Answer ' + LETTERS[i] + ' is missing.');
    }
    q.answers.forEach(function (a, n) {
      if (a.trim().length > MAX_ANSWER) {
        warnings.push('Answer ' + LETTERS[n] + ' is ' + a.trim().length + ' characters (over ' + MAX_ANSWER + ').');
      }
    });
    if (q.correct < 0 || q.correct > 3) errors.push('No correct answer is chosen.');
    else if (!filled[q.correct]) errors.push('The correct answer (' + LETTERS[q.correct] + ') is empty.');
    if (!(q.time_limit >= 5 && q.time_limit <= 300)) errors.push('The time limit must be 5 to 300 seconds.');
    var image = q.image || '';
    if (/^http:\/\//i.test(image)) errors.push('The picture link must start with https://');
    else if (image.indexOf('file:') === 0) {
      warnings.push('The picture file "' + image.slice(5) + '" has not been added yet.');
    }
    return { errors: errors, warnings: warnings };
  }

  // The plan's JSON format: answers without the empty slots.
  function toGame(list) {
    return list.map(function (q) {
      var out = {
        question: q.question.trim(),
        answers: q.answers.map(function (a) { return a.trim(); }).filter(Boolean),
        correct: q.correct,
        time_limit: Math.round(q.time_limit)
      };
      if (q.double) out.double = true;
      if (q.image) out.image = q.image;
      return out;
    });
  }

  var api = {
    MAX_QUESTION: MAX_QUESTION, MAX_ANSWER: MAX_ANSWER, LETTERS: LETTERS,
    parseCSV: parseCSV, fromCSV: fromCSV, fromJSON: fromJSON, parse: parse,
    validate: validate, toGame: toGame, blank: blank
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MBQuiz = api;
})(typeof window !== 'undefined' ? window : this);
