'use strict';

const crypto = require('crypto');
const { isRude, cleanNickname } = require('./nicknames');

const AVATARS = [
  'giraffe', 'lion', 'owl', 'chameleon', 'hippo', 'flamingo',
  'tortoise', 'cheetah', 'elephant', 'zebra', 'parrot', 'hedgehog'
];
const COLOR_COUNT = 6;

const LIMITS = {
  maxPlayers: 300,
  maxQuestions: 200,
  questionChars: 300, // hard cap; the host screen warns above 120
  answerChars: 150, // hard cap; the host screen warns above 75
  minTime: 5,
  maxTime: 300,
  nicknameChars: 15,
  imageChars: 600,
  imageBytes: 4 * 1024 * 1024, // one uploaded picture
  gameImageBytes: 40 * 1024 * 1024 // all uploaded pictures in one game
};

const ANSWER_GRACE_MS = 300; // allowance for network delay at the buzzer
const STREAK_BONUS = 100;
const STREAK_FROM = 3;

const token = () => crypto.randomBytes(16).toString('hex');

// points = round(1000 * (1 - (time_taken / time_limit) / 2))
function calcPoints(timeTakenMs, timeLimitSeconds) {
  const frac = Math.min(Math.max(timeTakenMs / (timeLimitSeconds * 1000), 0), 1);
  return Math.round(1000 * (1 - frac / 2));
}

function sanitizeQuestions(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'There are no questions to play.' };
  if (raw.length > LIMITS.maxQuestions) return { error: `Too many questions (the limit is ${LIMITS.maxQuestions}).` };
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const q = raw[i] || {};
    const n = i + 1;
    const text = String(q.question == null ? '' : q.question).trim();
    if (!text) return { error: `Question ${n} has no question text.` };
    if (text.length > LIMITS.questionChars) return { error: `Question ${n} is too long.` };
    if (!Array.isArray(q.answers)) return { error: `Question ${n} has no answers.` };
    const answers = q.answers.map((a) => String(a == null ? '' : a).trim());
    if (answers.length < 2 || answers.length > 4 || answers.some((a) => !a)) {
      return { error: `Question ${n} needs 2 to 4 answers with no gaps.` };
    }
    if (answers.some((a) => a.length > LIMITS.answerChars)) return { error: `Question ${n} has an answer that is too long.` };
    const correct = Number(q.correct);
    if (!Number.isInteger(correct) || correct < 0 || correct >= answers.length) {
      return { error: `Question ${n} has no correct answer.` };
    }
    let time = Number(q.time_limit);
    if (!Number.isFinite(time)) time = 20;
    time = Math.round(time);
    if (time < LIMITS.minTime || time > LIMITS.maxTime) {
      return { error: `Question ${n}: the time limit must be ${LIMITS.minTime} to ${LIMITS.maxTime} seconds.` };
    }
    // Optional picture: an https link, a file that ships with the game, or
    // "upload" when the host screen is about to send the file itself.
    let image = null;
    let wantsUpload = false;
    const rawImage = String(q.image == null ? '' : q.image).trim();
    if (rawImage === 'upload') wantsUpload = true;
    else if (rawImage) {
      const ok = rawImage.length <= LIMITS.imageChars &&
        (/^https:\/\/[^\s<>"'`\\]+$/.test(rawImage) || /^\/samples\/[\w\-./]+$/.test(rawImage)) &&
        !rawImage.includes('..');
      if (!ok) return { error: `Question ${n}: the picture link must start with https://` };
      image = rawImage;
    }
    out.push({ question: text, answers, correct, time_limit: time, double: q.double === true, image, wantsUpload });
  }
  return { questions: out };
}

function csvCell(value) {
  let s = String(value == null ? '' : value);
  // Stop spreadsheet apps from treating a nickname as a formula.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

class Game {
  constructor(pin, questions, opts = {}) {
    this.pin = pin;
    this.hostKey = token();
    this.questions = questions;
    this.streakBonus = opts.streakBonus !== false;
    this.getReadyMs = opts.getReadyMs;
    this.podiumMs = opts.podiumMs;
    this.phase = 'lobby'; // lobby, getready, question, reveal, scoreboard, podium
    this.qIndex = -1;
    this.players = new Map();
    this.banned = new Set();
    this.prev = new Map(); // standings before the latest question, for animation
    this.timer = null;
    this.phaseStart = Date.now();
    this.questionStart = 0;
    this.podiumDone = false;
    this.lastActive = Date.now();
    this.listener = () => {};
    this.images = new Map(); // uploaded pictures, kept in memory with the game
    this.imageBytes = 0;
  }

  // Stores a picture the host uploaded for one question. The link uses a
  // random id so players cannot guess the pictures of later questions.
  addImage(index, type, data) {
    const q = this.questions[index];
    if (!q || !q.wantsUpload) return { error: 'That question is not waiting for a picture.' };
    if (this.phase !== 'lobby') return { error: 'The game has already started.' };
    if (data.length > LIMITS.imageBytes) return { error: 'That picture is too big.' };
    if (this.imageBytes + data.length > LIMITS.gameImageBytes) return { error: 'This quiz has too many large pictures.' };
    const id = crypto.randomBytes(9).toString('hex');
    this.images.set(id, { type, data });
    this.imageBytes += data.length;
    q.image = `/img/${this.pin}/${id}`;
    q.wantsUpload = false;
    this.lastActive = Date.now();
    return { ok: true, bytes: data.length };
  }

  emit(type, payload) {
    this.lastActive = Date.now();
    this.listener(type, payload);
  }

  setTimer(fn, ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(fn, ms);
  }

  destroy() {
    clearTimeout(this.timer);
    this.timer = null;
    this.images.clear();
    this.imageBytes = 0;
  }

  // ---------- players ----------

  findByNickname(nickname) {
    const key = nickname.toLowerCase();
    for (const p of this.players.values()) if (p.nickname.toLowerCase() === key) return p;
    return null;
  }

  join({ nickname, avatar, color }) {
    const name = cleanNickname(nickname, LIMITS.nicknameChars);
    if (!name) return { error: 'Type a nickname first.' };
    if (isRude(name)) return { error: "That nickname isn't allowed. Please pick a kind one." };
    if (this.banned.has(name.toLowerCase())) return { error: 'That nickname was removed from this game.' };

    const existing = this.findByNickname(name);
    if (existing) {
      // A player who dropped and lost their saved session may take their own
      // name back. A name that is in use right now is refused.
      if (existing.connected) return { error: 'Someone already has that nickname. Try another one.' };
      existing.token = token();
      return { player: existing, rejoined: true };
    }
    if (this.players.size >= LIMITS.maxPlayers) return { error: 'This game is full.' };

    // Questions that finished before this player arrived count as unanswered.
    let missedMs = 0;
    const done = this.phase === 'reveal' || this.phase === 'scoreboard' || this.phase === 'podium'
      ? this.qIndex + 1 : Math.max(this.qIndex, 0);
    for (let i = 0; i < done; i++) missedMs += this.questions[i].time_limit * 1000;

    const player = {
      id: crypto.randomBytes(6).toString('hex'),
      token: token(),
      nickname: name,
      avatar: AVATARS.includes(avatar) ? avatar : AVATARS[0],
      color: Number.isInteger(color) && color >= 0 && color < COLOR_COUNT ? color : 0,
      score: 0,
      streak: 0,
      totalTimeMs: missedMs,
      lastGain: 0,
      answers: [],
      connected: false,
      socketId: null
    };
    this.players.set(player.id, player);
    return { player };
  }

  rejoin(playerId, playerToken) {
    const p = this.players.get(playerId);
    if (!p || !playerToken || p.token !== playerToken) return null;
    return p;
  }

  kick(playerId) {
    const p = this.players.get(playerId);
    if (!p) return null;
    this.players.delete(playerId);
    this.banned.add(p.nickname.toLowerCase());
    this.prev.delete(playerId);
    this.emit('kicked', p);
    if (this.phase === 'question') this.checkAllAnswered();
    this.emit('state');
    return p;
  }

  setConnected(p, socketId) {
    p.connected = !!socketId;
    p.socketId = socketId || null;
    if (!p.connected && this.phase === 'question') this.checkAllAnswered();
    this.emit('state');
  }

  // ---------- flow ----------

  start() {
    if (this.phase !== 'lobby') return { error: 'The game has already started.' };
    if (this.players.size === 0) return { error: 'Wait for at least one player to join.' };
    this.startQuestion(0);
    return { ok: true };
  }

  startQuestion(index) {
    this.qIndex = index;
    this.phase = 'getready';
    this.phaseStart = Date.now();
    this.setTimer(() => this.openAnswers(), this.getReadyMs);
    this.emit('state');
  }

  openAnswers() {
    this.phase = 'question';
    this.questionStart = this.phaseStart = Date.now();
    const q = this.questions[this.qIndex];
    this.setTimer(() => this.endQuestion(), q.time_limit * 1000 + ANSWER_GRACE_MS);
    this.emit('state');
  }

  answer(p, choice) {
    if (this.phase !== 'question') return { error: 'Answers are closed.' };
    const q = this.questions[this.qIndex];
    if (p.answers[this.qIndex]) return { error: 'You already answered.' };
    if (!Number.isInteger(choice) || choice < 0 || choice >= q.answers.length) return { error: 'Not a valid answer.' };
    const taken = Date.now() - this.questionStart;
    const limitMs = q.time_limit * 1000;
    if (taken > limitMs + ANSWER_GRACE_MS) return { error: 'Time is up.' };
    p.answers[this.qIndex] = { choice, timeMs: Math.min(Math.max(taken, 0), limitMs) };
    this.emit('answers');
    this.checkAllAnswered();
    return { ok: true };
  }

  answersIn() {
    let n = 0;
    for (const p of this.players.values()) if (p.answers[this.qIndex]) n++;
    return n;
  }

  checkAllAnswered() {
    if (this.phase !== 'question') return;
    let online = 0;
    let waiting = 0;
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      online++;
      if (!p.answers[this.qIndex]) waiting++;
    }
    if (online > 0 && waiting === 0) this.endQuestion();
  }

  endQuestion() {
    if (this.phase !== 'question') return;
    clearTimeout(this.timer);
    const q = this.questions[this.qIndex];
    const limitMs = q.time_limit * 1000;

    this.prev = new Map();
    for (const row of this.standings()) this.prev.set(row.id, { rank: row.rank, score: row.score });

    for (const p of this.players.values()) {
      const a = p.answers[this.qIndex];
      p.lastGain = 0;
      if (a && a.choice === q.correct) {
        p.streak += 1;
        const bonus = this.streakBonus && p.streak >= STREAK_FROM ? STREAK_BONUS : 0;
        a.correct = true;
        a.bonus = bonus;
        // Double-points questions double the speed points; the streak bonus stays +100.
        a.points = calcPoints(a.timeMs, q.time_limit) * (q.double ? 2 : 1) + bonus;
        p.score += a.points;
        p.lastGain = a.points;
        p.totalTimeMs += a.timeMs;
      } else {
        p.streak = 0;
        if (a) {
          a.correct = false;
          a.bonus = 0;
          a.points = 0;
          p.totalTimeMs += a.timeMs;
        } else {
          p.answers[this.qIndex] = null; // no answer
          p.totalTimeMs += limitMs;
        }
      }
    }
    this.phase = 'reveal';
    this.phaseStart = Date.now();
    this.emit('state');
  }

  // The host's "Next" button, and "Skip" during a question.
  next() {
    const last = this.qIndex >= this.questions.length - 1;
    if (this.phase === 'question') {
      this.endQuestion();
    } else if (this.phase === 'reveal') {
      // After the last question go straight to the podium so the scoreboard
      // doesn't give the winners away.
      if (last) this.startPodium();
      else {
        this.phase = 'scoreboard';
        this.phaseStart = Date.now();
        this.emit('state');
      }
    } else if (this.phase === 'scoreboard') {
      if (last) this.startPodium();
      else this.startQuestion(this.qIndex + 1);
    } else {
      return { error: 'Nothing to move on to.' };
    }
    return { ok: true };
  }

  startPodium() {
    this.phase = 'podium';
    this.phaseStart = Date.now();
    this.podiumDone = false;
    // Players see their final place only after the big-screen podium reveal.
    this.setTimer(() => {
      this.podiumDone = true;
      this.emit('state');
    }, this.podiumMs);
    this.emit('state');
  }

  // ---------- views of the game ----------

  // Highest score first; ties are broken by the lowest total answer time.
  standings() {
    const rows = Array.from(this.players.values()).sort((a, b) =>
      b.score - a.score || a.totalTimeMs - b.totalTimeMs || a.nickname.localeCompare(b.nickname));
    return rows.map((p, i) => ({
      id: p.id,
      rank: i + 1,
      nickname: p.nickname,
      avatar: p.avatar,
      color: p.color,
      score: p.score,
      gain: p.lastGain,
      totalTimeMs: p.totalTimeMs,
      connected: p.connected
    }));
  }

  results() {
    const total = this.questions.length;
    const players = this.standings().map((row) => {
      const p = this.players.get(row.id);
      const marks = [];
      for (let i = 0; i < total; i++) {
        const a = p.answers[i];
        marks.push(a ? (a.correct ? 1 : 0) : null);
      }
      return { ...row, correctCount: marks.filter((m) => m === 1).length, marks };
    });
    const questions = this.questions.map((q, i) => {
      const correctCount = players.filter((p) => p.marks[i] === 1).length;
      const answered = players.filter((p) => p.marks[i] !== null).length;
      return {
        index: i,
        question: q.question,
        correctAnswer: q.answers[q.correct],
        double: q.double,
        correctCount,
        answered,
        percent: players.length ? Math.round((correctCount / players.length) * 100) : 0
      };
    });
    const hardest = questions.slice().sort((a, b) => a.percent - b.percent || a.index - b.index).slice(0, 5);
    return { players, questions, hardest };
  }

  resultsCsv() {
    const { players } = this.results();
    const header = ['rank', 'nickname', 'avatar', 'score', 'correct', 'questions', 'total_answer_time_s'];
    this.questions.forEach((_, i) => header.push(`Q${i + 1}`));
    const lines = [header.join(',')];
    for (const p of players) {
      const row = [p.rank, p.nickname, p.avatar, p.score, p.correctCount, this.questions.length,
        (p.totalTimeMs / 1000).toFixed(1)];
      for (const m of p.marks) row.push(m === 1 ? 'right' : m === 0 ? 'wrong' : 'no answer');
      lines.push(row.map(csvCell).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  remainingMs() {
    const q = this.questions[this.qIndex];
    if (this.phase === 'getready') return Math.max(0, this.getReadyMs - (Date.now() - this.phaseStart));
    if (this.phase === 'question') return Math.max(0, q.time_limit * 1000 - (Date.now() - this.questionStart));
    return 0;
  }

  hostState() {
    const q = this.questions[this.qIndex];
    const standings = this.standings();
    const s = {
      pin: this.pin,
      phase: this.phase,
      streakBonus: this.streakBonus,
      qIndex: this.qIndex,
      total: this.questions.length,
      players: standings,
      answersIn: 0
    };
    if (q && this.phase !== 'lobby' && this.phase !== 'podium') {
      s.question = { text: q.question, answers: q.answers, timeLimit: q.time_limit, double: q.double, image: q.image };
      s.remainingMs = this.remainingMs();
      s.answersIn = this.answersIn();
    }
    if (this.phase === 'reveal' || this.phase === 'scoreboard') {
      const counts = q.answers.map(() => 0);
      for (const p of this.players.values()) {
        const a = p.answers[this.qIndex];
        if (a) counts[a.choice]++;
      }
      s.reveal = { correct: q.correct, counts };
    }
    if (this.phase === 'scoreboard') {
      s.scoreboard = standings
        .map((row) => {
          const before = this.prev.get(row.id);
          return { ...row, prevRank: before ? before.rank : null, prevScore: before ? before.score : 0 };
        })
        .filter((row) => row.rank <= 5 || (row.prevRank && row.prevRank <= 5));
    }
    if (this.phase === 'podium') {
      s.results = this.results();
      s.podiumElapsedMs = Date.now() - this.phaseStart;
    }
    return s;
  }

  playerState(p) {
    const q = this.questions[this.qIndex];
    const s = {
      pin: this.pin,
      phase: this.phase,
      qIndex: this.qIndex,
      total: this.questions.length,
      playerCount: this.players.size,
      me: { nickname: p.nickname, avatar: p.avatar, color: p.color, score: p.score, streak: p.streak }
    };
    if (this.phase === 'getready' || this.phase === 'question') {
      s.question = { text: q.question, answers: q.answers, timeLimit: q.time_limit, double: q.double, image: q.image };
      s.remainingMs = this.remainingMs();
      const a = p.answers[this.qIndex];
      s.answered = a ? a.choice : null;
    }
    if (this.phase === 'reveal' || this.phase === 'scoreboard') {
      const a = p.answers[this.qIndex];
      if (a !== undefined) {
        const isLast = this.qIndex >= this.questions.length - 1;
        const r = {
          answered: !!a,
          correct: !!(a && a.correct),
          points: a ? a.points : 0,
          bonus: a ? a.bonus : 0,
          streak: p.streak,
          correctIndex: q.correct,
          correctText: q.answers[q.correct],
          double: q.double,
          isLast
        };
        if (!isLast) {
          const rows = this.standings();
          const i = rows.findIndex((row) => row.id === p.id);
          r.rank = i + 1;
          if (i > 0) r.behind = { nickname: rows[i - 1].nickname, points: rows[i - 1].score - p.score };
        }
        s.result = r;
      }
    }
    if (this.phase === 'podium' && this.podiumDone) {
      const rows = this.standings();
      const i = rows.findIndex((row) => row.id === p.id);
      s.final = {
        rank: i + 1,
        score: p.score,
        correctCount: p.answers.filter((a) => a && a.correct).length
      };
    }
    return s;
  }
}

class GameStore {
  constructor(opts = {}) {
    this.games = new Map();
    this.opts = {
      getReadyMs: Number(opts.getReadyMs) >= 0 ? Number(opts.getReadyMs) : 4000,
      podiumMs: Number(opts.podiumMs) >= 0 ? Number(opts.podiumMs) : 10000,
      idleMs: opts.idleMs || 4 * 60 * 60 * 1000
    };
  }

  create(rawQuestions, { streakBonus } = {}) {
    const clean = sanitizeQuestions(rawQuestions);
    if (clean.error) return { error: clean.error };
    let pin;
    do pin = String(crypto.randomInt(100000, 1000000));
    while (this.games.has(pin));
    const game = new Game(pin, clean.questions, { ...this.opts, streakBonus });
    this.games.set(pin, game);
    return { game };
  }

  get(pin) {
    return this.games.get(String(pin == null ? '' : pin).replace(/\D/g, '')) || null;
  }

  remove(pin) {
    const game = this.games.get(pin);
    if (!game) return;
    game.destroy();
    this.games.delete(pin);
  }

  // Forget games nobody has touched for a few hours.
  sweep(onRemove) {
    const now = Date.now();
    for (const game of this.games.values()) {
      if (now - game.lastActive > this.opts.idleMs) {
        if (onRemove) onRemove(game);
        this.remove(game.pin);
      }
    }
  }
}

module.exports = { Game, GameStore, calcPoints, sanitizeQuestions, AVATARS, COLOR_COUNT, LIMITS };
