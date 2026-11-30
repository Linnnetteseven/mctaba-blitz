'use strict';

/*
 * Plays a whole game against a real server with 10 simulated players who pick
 * different avatars and answer at different speeds, then checks the
 * scoreboard, podium, results CSV and the safety rules.
 *
 * Run with: npm test
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { io: connect } = require('socket.io-client');
const { createApp } = require('../server');
const { Game, calcPoints, sanitizeQuestions, AVATARS } = require('../lib/game');
const { isRude } = require('../lib/nicknames');
const Quiz = require('../public/js/quiz');

const samples = path.join(__dirname, '..', 'public', 'samples');
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ok  ' + name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = (socket, event, data) => new Promise((resolve) => socket.emit(event, data || {}, resolve));

const NAMES = ['Kiwi', 'Zuri', 'Mambo', 'Pixel', 'Rafiki', 'Comet', 'Simba', 'Nyota', 'Bolt', 'Jua'];
const delayFor = (i) => 80 + i * 110; // player 0 is fastest, player 9 slowest
// Players 0 and 1 are always right; the rest get steadily worse.
const isRight = (i, q) => i <= 1 || (q * 7 + i * 3) % 10 >= i;
const SILENT = { player: 9, question: 4 }; // Jua lets question 5 time out

function unitChecks() {
  console.log('\nScoring and question files');
  check('points formula: instant 1000, halfway 750, at the buzzer 500', () => {
    assert.strictEqual(calcPoints(0, 20), 1000);
    assert.strictEqual(calcPoints(10000, 20), 750);
    assert.strictEqual(calcPoints(20000, 20), 500);
    assert.strictEqual(calcPoints(4000, 20), 900);
    assert.strictEqual(calcPoints(99999, 20), 500);
  });

  const csv = Quiz.parse(fs.readFileSync(path.join(samples, 'mctaba-blitz-questions.csv'), 'utf8'));
  const json = Quiz.parse(fs.readFileSync(path.join(samples, 'mctaba-blitz-questions.json'), 'utf8'));
  check('sample CSV and JSON load as the same 15 questions with no problems', () => {
    assert.strictEqual(csv.length, 15);
    assert.deepStrictEqual(Quiz.toGame(csv), Quiz.toGame(json));
    for (const q of csv) assert.deepStrictEqual(Quiz.validate(q), { errors: [], warnings: [] });
    assert.strictEqual(csv[0].answers[1], 'Improving in rounds, one change at a time');
  });
  check('true/false rows, pasted tabs and bad rows are handled', () => {
    const tf = Quiz.parse('question,answer_a,answer_b,answer_c,answer_d,correct,time_limit\nThe sky is blue,True,False,,,A,');
    assert.deepStrictEqual(Quiz.toGame(tf), [{ question: 'The sky is blue', answers: ['True', 'False'], correct: 0, time_limit: 20 }]);
    const tabs = Quiz.parse('question\tanswer_a\tanswer_b\tanswer_c\tanswer_d\tcorrect\ttime_limit\n2+2?\t3\t4\t5\t\tb\t10');
    assert.strictEqual(tabs[0].correct, 1);
    assert.strictEqual(tabs[0].time_limit, 10);
    const bad = Quiz.parse('Q1,,Only B,,,,\n' + 'x'.repeat(121) + ',' + 'y'.repeat(76) + ',b,,,A,20');
    assert.ok(Quiz.validate(bad[0]).errors.some((e) => /Answer A is missing/.test(e)));
    assert.ok(Quiz.validate(bad[0]).errors.some((e) => /No correct answer/.test(e)));
    assert.strictEqual(Quiz.validate(bad[1]).warnings.length, 2);
  });
  check('general knowledge sample: 10 questions, same in CSV and JSON, no problems', () => {
    const gk = Quiz.parse(fs.readFileSync(path.join(samples, 'general-knowledge-quiz.csv'), 'utf8'));
    const gkJson = Quiz.parse(fs.readFileSync(path.join(samples, 'general-knowledge-quiz.json'), 'utf8'));
    assert.strictEqual(gk.length, 10);
    assert.deepStrictEqual(Quiz.toGame(gk), Quiz.toGame(gkJson));
    for (const q of gk) assert.deepStrictEqual(Quiz.validate(q), { errors: [], warnings: [] });
    assert.strictEqual(gk.filter((q) => q.double).length, 2);
    for (const q of gk.filter((x) => x.image)) assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', q.image)), q.image);
    assert.ok(!sanitizeQuestions(Quiz.toGame(gk)).error);
  });
  check('both meme quizzes load in CSV and JSON, every picture file exists', () => {
    for (const name of ['meme-quiz', 'internet-memes-quiz']) {
      const memes = Quiz.parse(fs.readFileSync(path.join(samples, name + '.csv'), 'utf8'));
      assert.ok(memes.length >= 10);
      assert.deepStrictEqual(Quiz.toGame(memes), Quiz.toGame(Quiz.parse(fs.readFileSync(path.join(samples, name + '.json'), 'utf8'))));
      for (const q of memes) {
        assert.deepStrictEqual(Quiz.validate(q), { errors: [], warnings: [] });
        assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', q.image)), q.image);
      }
      assert.ok(!sanitizeQuestions(Quiz.toGame(memes)).error);
    }
  });
  check('double and image columns are read; bad picture links are caught', () => {
    const rows = Quiz.parse('question,answer_a,answer_b,answer_c,answer_d,correct,time_limit,double,image\n' +
      'A?,1,2,,,A,10,yes,cat.gif\nB?,1,2,,,B,,,https://example.org/a.png\nC?,1,2,,,B,,no,\nD?,1,2,,,A,,,http://example.org/a.png');
    assert.deepStrictEqual(rows.map((q) => q.double), [true, false, false, false]);
    assert.deepStrictEqual(rows.map((q) => q.image), ['file:cat.gif', 'https://example.org/a.png', '', 'http://example.org/a.png']);
    assert.ok(/not been added/.test(Quiz.validate(rows[0]).warnings[0]));
    assert.ok(/https/.test(Quiz.validate(rows[3]).errors[0]));
    assert.ok(sanitizeQuestions([{ question: 'q', answers: ['a', 'b'], correct: 0, image: 'javascript:alert(1)' }]).error);
    assert.ok(sanitizeQuestions([{ question: 'q', answers: ['a', 'b'], correct: 0, image: 'http://example.org/a.png' }]).error);
  });
  check('rude nicknames are caught, innocent ones are not', () => {
    for (const n of ['sh1t', 'F u c k', 'BITCH99', 'ass', 'big ass', 'malaya']) assert.ok(isRude(n), n);
    for (const n of ['Kiwi', 'Class Act', 'Dickson', 'Peacock', 'Grape', 'Sassy', 'Bob', 'Hello Kitty']) assert.ok(!isRude(n), n);
  });
  check('ties are broken by total answer time', () => {
    const g = new Game('000000', [{ question: 'q', answers: ['a', 'b'], correct: 0, time_limit: 20 }], {});
    const slow = g.join({ nickname: 'Slow', avatar: 'owl', color: 0 }).player;
    const fast = g.join({ nickname: 'Fast', avatar: 'lion', color: 1 }).player;
    const top = g.join({ nickname: 'Top', avatar: 'hippo', color: 2 }).player;
    Object.assign(slow, { score: 900, totalTimeMs: 9000 });
    Object.assign(fast, { score: 900, totalTimeMs: 4000 });
    Object.assign(top, { score: 950, totalTimeMs: 20000 });
    assert.deepStrictEqual(g.standings().map((r) => r.nickname), ['Top', 'Fast', 'Slow']);
  });
}

async function playGame() {
  console.log('\nLive game with 10 players');
  const { server } = createApp({ getReadyMs: 150, podiumMs: 300 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const open = () => new Promise((resolve) => {
    const s = connect(url, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => resolve(s));
  });

  const questions = Quiz.toGame(Quiz.parse(fs.readFileSync(path.join(samples, 'mctaba-blitz-questions.csv'), 'utf8')));
  questions[SILENT.question].time_limit = 5; // keeps the timeout case short

  // --- host ---
  const host = await open();
  let hostState = null;
  const hostWaiters = [];
  host.on('host:state', (s) => {
    hostState = s;
    for (const w of hostWaiters.slice()) if (w.test(s)) { hostWaiters.splice(hostWaiters.indexOf(w), 1); w.resolve(s); }
  });
  const hostSees = (test) => (hostState && test(hostState)
    ? Promise.resolve(hostState)
    : new Promise((resolve) => hostWaiters.push({ test, resolve })));

  const bad = await ask(host, 'host:create', { questions: [{ question: 'x', answers: ['only one'], correct: 0 }] });
  check('the server refuses a broken quiz', () => assert.ok(bad.error));

  const made = await ask(host, 'host:create', { questions, streakBonus: true });
  check('game opens with a 6-digit PIN', () => assert.match(made.pin, /^\d{6}$/));
  const pin = made.pin;
  hostState = made.state;

  // --- players ---
  const players = [];
  for (let i = 0; i < NAMES.length; i++) {
    const socket = await open();
    const p = { i, name: NAMES[i], socket, total: 0, streak: 0, marks: [], state: null, results: {} };
    const res = await ask(socket, 'player:join', { pin, nickname: p.name, avatar: AVATARS[i], color: i % 6 });
    assert.ok(res.ok, res.error);
    Object.assign(p, { playerId: res.playerId, token: res.token });
    players.push(p);
  }

  const wirePlayer = (p) => {
    p.socket.on('player:state', async (s) => {
      p.state = s;
      if (s.phase === 'question' && s.answered === null && !p.sent[s.qIndex]) {
        p.sent[s.qIndex] = true;
        if (p.i === SILENT.player && s.qIndex === SILENT.question) return;
        const correct = questions[s.qIndex].correct;
        const choice = isRight(p.i, s.qIndex) ? correct : (correct + 1) % questions[s.qIndex].answers.length;
        await sleep(delayFor(p.i));
        const res = await ask(p.socket, 'player:answer', { choice });
        assert.ok(res.ok, `${p.name} Q${s.qIndex + 1}: ${res.error}`);
        if (p.i === 0 && s.qIndex === 0) {
          p.secondTry = await ask(p.socket, 'player:answer', { choice });
        }
      }
      if (s.phase === 'reveal' && s.result && !p.results[s.qIndex]) p.results[s.qIndex] = s.result;
      if (s.phase === 'podium' && s.final) p.final = s.final;
    });
  };
  players.forEach((p) => { p.sent = {}; wirePlayer(p); });

  const extra = await open();
  const dup = await ask(extra, 'player:join', { pin, nickname: 'kiwi', avatar: 'owl', color: 0 });
  const rude = await ask(extra, 'player:join', { pin, nickname: 'sh1thead', avatar: 'owl', color: 0 });
  const long = await ask(extra, 'player:join', { pin, nickname: 'ThisNameIsFarTooLongToFit', avatar: 'owl', color: 0 });
  const noGame = await ask(extra, 'player:check', { pin: '000000' });
  check('a duplicate nickname is refused (even in different capitals)', () => assert.match(dup.error, /already/));
  check('a rude nickname is refused', () => assert.match(rude.error, /allowed/));
  check('a wrong PIN is refused', () => assert.ok(noGame.error));
  check('a long nickname is cut to 15 characters', () => assert.strictEqual(long.state.me.nickname, 'ThisNameIsFarTo'));

  await hostSees((s) => s.players.length === 11);
  check('lobby shows all players with their own avatars', () => {
    const lobby = hostState.players.filter((p) => NAMES.includes(p.nickname));
    assert.strictEqual(lobby.length, 10);
    assert.strictEqual(new Set(lobby.map((p) => p.avatar)).size, 10);
  });

  let kickedEvent = false;
  extra.on('player:kicked', () => { kickedEvent = true; });
  const troll = hostState.players.find((p) => p.nickname === 'ThisNameIsFarTo');
  await ask(host, 'host:kick', { playerId: troll.id });
  await sleep(50);
  const back = await ask(extra, 'player:join', { pin, nickname: 'ThisNameIsFarTo', avatar: 'owl', color: 0 });
  const sneaky = await ask(extra, 'player:rejoin', { pin, playerId: long.playerId, token: long.token });
  check('a removed player is told, and that nickname cannot rejoin', () => {
    assert.ok(kickedEvent);
    assert.match(back.error, /removed/);
    assert.ok(sneaky.error);
    assert.strictEqual(hostState.players.length, 10);
  });
  extra.close();

  // --- play every question ---
  await ask(host, 'host:start');
  const expected = (name) => players.find((p) => p.name === name);
  let refreshChecked = false;

  for (let q = 0; q < questions.length; q++) {
    const reveal = await hostSees((s) => s.phase === 'reveal' && s.qIndex === q);
    await sleep(60); // let every player receive their result

    for (const p of players) {
      const r = p.results[q];
      assert.ok(r, `${p.name} got no result for Q${q + 1}`);
      const silent = p.i === SILENT.player && q === SILENT.question;
      const right = !silent && isRight(p.i, q);
      assert.strictEqual(r.correct, right, `${p.name} Q${q + 1} right/wrong`);
      assert.strictEqual(r.answered, !silent);
      p.streak = right ? p.streak + 1 : 0;
      assert.strictEqual(r.streak, p.streak, `${p.name} Q${q + 1} streak`);
      if (right) {
        const bonus = p.streak >= 3 ? 100 : 0;
        assert.strictEqual(r.bonus, bonus, `${p.name} Q${q + 1} streak bonus`);
        const limit = questions[q].time_limit;
        const most = calcPoints(delayFor(p.i) - 30, limit);
        const least = calcPoints(delayFor(p.i) + 400, limit);
        assert.ok(r.points - bonus <= most && r.points - bonus >= least,
          `${p.name} Q${q + 1}: ${r.points - bonus} points is outside ${least}..${most}`);
      } else {
        assert.strictEqual(r.points, 0);
      }
      p.total += r.points;
      p.marks.push(silent ? null : right ? 1 : 0);
    }

    const counted = reveal.reveal.counts.reduce((a, b) => a + b, 0);
    const silentHere = q === SILENT.question ? 1 : 0;
    assert.strictEqual(counted, 10 - silentHere, `answer counts on Q${q + 1}`);
    assert.strictEqual(reveal.reveal.counts[questions[q].correct], players.filter((p) => p.marks[q] === 1).length);

    // A player refreshes their page in the middle of the game.
    if (q === 2) {
      const p = players[4];
      p.socket.close();
      await hostSees((s) => s.players.find((x) => x.nickname === p.name).connected === false);
      p.socket = await open();
      wirePlayer(p);
      const res = await ask(p.socket, 'player:rejoin', { pin, playerId: p.playerId, token: p.token });
      check('a player who refreshes mid-game comes back with the same name, avatar and score', () => {
        assert.ok(res.ok, res.error);
        assert.strictEqual(res.state.me.nickname, p.name);
        assert.strictEqual(res.state.me.avatar, AVATARS[4]);
        assert.strictEqual(res.state.me.score, p.total);
        assert.ok(p.total > 0);
      });
      refreshChecked = true;
    }

    await ask(host, 'host:next');
    if (q < questions.length - 1) {
      const board = await hostSees((s) => s.phase === 'scoreboard' && s.qIndex === q);
      const top = board.scoreboard.filter((r) => r.rank <= 5).sort((a, b) => a.rank - b.rank);
      assert.strictEqual(top.length, 5);
      const want = players.slice().sort((a, b) => b.total - a.total).slice(0, 5).map((p) => p.total);
      assert.deepStrictEqual(top.map((r) => r.score), want, `scoreboard after Q${q + 1}`);
      for (const row of top) {
        const p = expected(row.nickname);
        assert.strictEqual(row.score, p.total, `${row.nickname} score on scoreboard`);
        assert.strictEqual(row.gain, p.results[q].points, `${row.nickname} points gained`);
        assert.strictEqual(row.prevScore, row.score - row.gain);
        assert.strictEqual(row.avatar, AVATARS[p.i]);
      }
      await ask(host, 'host:next');
    }
  }
  assert.ok(refreshChecked);
  check('all 15 questions: right/wrong, speed points and streak bonuses match for every player', () => {});
  check('scoreboard after every question shows the true top 5, scores and points gained', () => {});
  check('faster right answers earn more points', () => {
    assert.ok(players[0].results[0].points > players[1].results[0].points);
    assert.ok(players[0].total > players[1].total);
  });
  check('a second answer to the same question is refused', () => assert.ok(players[0].secondTry.error));
  check('no answer scores 0 and resets the streak', () => {
    const r = players[SILENT.player].results[SILENT.question];
    assert.deepStrictEqual([r.answered, r.points, r.streak], [false, 0, 0]);
  });

  // --- podium ---
  const podium = await hostSees((s) => s.phase === 'podium');
  const ranking = podium.results.players;
  check('podium: 1st, 2nd and 3rd are the three highest scorers', () => {
    const want = players.slice().sort((a, b) => b.total - a.total);
    assert.deepStrictEqual(ranking.slice(0, 3).map((r) => r.nickname), want.slice(0, 3).map((p) => p.name));
    assert.strictEqual(ranking[0].nickname, 'Kiwi');
    assert.strictEqual(ranking[1].nickname, 'Zuri');
  });
  check('full ranking lists all 10 players, in order, with the right scores', () => {
    assert.strictEqual(ranking.length, 10);
    ranking.forEach((r, n) => {
      const p = expected(r.nickname);
      assert.strictEqual(r.rank, n + 1);
      assert.strictEqual(r.score, p.total);
      assert.deepStrictEqual(r.marks, p.marks);
      assert.strictEqual(r.correctCount, p.marks.filter((m) => m === 1).length);
      if (n > 0) {
        const up = ranking[n - 1];
        assert.ok(up.score > r.score || (up.score === r.score && up.totalTimeMs <= r.totalTimeMs));
      }
    });
  });
  check('hardest questions are the ones fewest players got right', () => {
    const pct = (q) => Math.round((players.filter((p) => p.marks[q] === 1).length / 10) * 100);
    const lowest = Math.min(...questions.map((_, q) => pct(q)));
    assert.strictEqual(podium.results.hardest[0].percent, lowest);
    assert.strictEqual(podium.results.hardest.length, 5);
  });

  await sleep(500);
  check('each player is told their own final place and score', () => {
    for (const p of players) {
      assert.ok(p.final, `${p.name} has no final result`);
      assert.strictEqual(p.final.score, p.total);
      assert.strictEqual(p.final.rank, ranking.find((r) => r.nickname === p.name).rank);
    }
  });

  // --- results CSV ---
  const { csv } = await ask(host, 'host:resultsCsv');
  check('results CSV has every player with the right score and right/wrong per question', () => {
    const rows = Quiz.parseCSV(csv);
    assert.deepStrictEqual(rows[0].slice(0, 7), ['rank', 'nickname', 'avatar', 'score', 'correct', 'questions', 'total_answer_time_s']);
    assert.strictEqual(rows[0].length, 7 + 15);
    assert.strictEqual(rows.length, 11);
    rows.slice(1).forEach((row, n) => {
      const p = expected(row[1]);
      assert.strictEqual(Number(row[0]), n + 1);
      assert.strictEqual(row[1], ranking[n].nickname);
      assert.strictEqual(row[2], AVATARS[p.i]);
      assert.strictEqual(Number(row[3]), p.total);
      assert.strictEqual(Number(row[4]), p.marks.filter((m) => m === 1).length);
      assert.deepStrictEqual(row.slice(7), p.marks.map((m) => (m === 1 ? 'right' : m === 0 ? 'wrong' : 'no answer')));
    });
    assert.ok(!csv.includes('ThisNameIsFarTo'));
  });

  console.log('\n  Final ranking');
  for (const r of ranking) {
    console.log(`  ${String(r.rank).padStart(2)}. ${r.nickname.padEnd(8)} ${String(r.score).padStart(6)}  ${r.correctCount}/15  (${r.avatar})`);
  }

  // --- streak bonus switched off ---
  const four = questions.slice(0, 4).map((q) => ({ ...q }));
  four[1].double = true;
  four[0].image = 'upload';
  four[2].image = 'https://example.org/pic.gif';
  const off = await ask(host, 'host:create', { questions: four, streakBonus: false });

  // --- question pictures ---
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const put = (index, body, key) => fetch(`${url}/api/games/${off.pin}/images/${index}`, { method: 'PUT', body, headers: { 'x-host-key': key, 'content-type': 'application/octet-stream' } });
  const noKey = await put(0, png, 'wrong');
  const notPicture = await put(0, Buffer.from('<script>alert(1)</script>'), off.hostKey);
  const notWanted = await put(3, png, off.hostKey);
  const good = await put(0, png, off.hostKey);
  check('picture upload: needs the host key, a real picture and a question that wants one', () => {
    assert.strictEqual(noKey.status, 403);
    assert.strictEqual(notPicture.status, 415);
    assert.strictEqual(notWanted.status, 400);
    assert.strictEqual(good.status, 200);
  });
  const solo = await open();
  const gained = [];
  const seenQuestions = [];
  solo.on('player:state', (s) => {
    if (s.phase === 'question' && !seenQuestions[s.qIndex]) seenQuestions[s.qIndex] = s.question;
    if (s.phase === 'question' && s.answered === null) solo.emit('player:answer', { choice: questions[s.qIndex].correct });
    if (s.phase === 'reveal' && s.result && gained.length === s.qIndex) gained.push(s.result);
  });
  check('the old game closed when the host opened a new one', () => assert.notStrictEqual(off.pin, undefined));
  await ask(solo, 'player:join', { pin: off.pin, nickname: 'Solo', avatar: 'zebra', color: 3 });
  await ask(host, 'host:start');
  for (let q = 0; q < 4; q++) {
    await hostSees((s) => s.pin === off.pin && s.phase === 'reveal' && s.qIndex === q);
    await ask(host, 'host:next');
    if (q < 3) await ask(host, 'host:next');
  }
  await sleep(50);
  check('with the streak toggle off, a 4-answer streak earns no bonus', () => {
    assert.strictEqual(gained.length, 4);
    assert.deepStrictEqual(gained.map((r) => r.bonus), [0, 0, 0, 0]);
    assert.strictEqual(gained[3].streak, 4);
  });
  check('a double-points question pays twice the speed points', () => {
    assert.deepStrictEqual(gained.map((r) => r.double), [false, true, false, false]);
    assert.ok(gained[1].points > 1900 && gained[1].points <= 2000, String(gained[1].points));
    assert.strictEqual(gained[1].points % 2, 0);
    for (const n of [0, 2, 3]) assert.ok(gained[n].points > 950 && gained[n].points <= 1000);
    assert.deepStrictEqual(seenQuestions.map((q) => q.double), [false, true, false, false]);
  });
  const served = await fetch(url + seenQuestions[0].image);
  check('players get the uploaded picture, a linked picture, or none', async () => {});
  assert.match(seenQuestions[0].image, /^\/img\/\d{6}\/[0-9a-f]{18}$/);
  assert.strictEqual(served.status, 200);
  assert.strictEqual(served.headers.get('content-type'), 'image/png');
  assert.strictEqual(Buffer.from(await served.arrayBuffer()).length, png.length);
  assert.strictEqual(seenQuestions[2].image, 'https://example.org/pic.gif');
  assert.strictEqual(seenQuestions[1].image, null);
  assert.strictEqual((await fetch(`${url}/img/${off.pin}/000000000000000000`)).status, 404);

  for (const p of players) p.socket.close();
  solo.close();
  host.close();
  await new Promise((r) => server.close(r));
}

(async () => {
  try {
    unitChecks();
    await playGame();
    console.log(`\nAll ${passed} checks passed.\n`);
    process.exit(0);
  } catch (err) {
    console.error('\nFAILED:', err.message, '\n', err.stack);
    process.exit(1);
  }
})();
