'use strict';

// A deliberately simple rude-word filter for nicknames. It is not perfect,
// which is why the host can also remove any player from the game.

// Blocked anywhere inside the nickname (after stripping spaces, symbols and
// "leet" spellings such as sh1t).
const BLOCK_ANYWHERE = [
  'fuck', 'shit', 'bitch', 'cunt', 'nigg', 'wank', 'penis', 'vagina', 'porn',
  'whore', 'slut', 'asshole', 'arsehole', 'bastard', 'pussy', 'boob', 'nude',
  'faggot', 'retard', 'sex', 'dildo', 'rapist', 'idiot', 'stupid', 'twat',
  'bollock', 'jerkoff', 'dumbass', 'jackass', 'butthole', 'nazi', 'hitler',
  // Swahili / Sheng
  'malaya', 'msenge', 'mboro', 'matako', 'mjinga', 'pumbavu', 'mkundu',
  'makende', 'shenzi', 'mavi ya', 'kumamako', 'kumanina'
].map((w) => w.replace(/[^a-z]/g, ''));

// Blocked only as a whole word, because they sit inside innocent words
// (class, Dickson, peacock, grape...).
const BLOCK_WHOLE_WORD = [
  'ass', 'arse', 'dick', 'cock', 'fag', 'rape', 'cum', 'tit', 'tits', 'hoe',
  'piss', 'crap', 'damn', 'hell', 'poo', 'butt', 'kuma', 'mavi', 'umbwa',
  'mbwa', 'fala', 'kill', 'die', 'fck', 'fuk', 'wtf', 'stfu'
];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

function unleet(s) {
  return s.toLowerCase().replace(/[013457@$!8]/g, (c) => LEET[c] || c);
}

function collapseRepeats(s) {
  return s.replace(/(.)\1+/g, '$1');
}

function isRude(nickname) {
  const plain = unleet(String(nickname));
  const words = plain.split(/[^a-z]+/).filter(Boolean);
  const joined = words.join('');
  const collapsed = collapseRepeats(joined);

  for (const bad of BLOCK_ANYWHERE) {
    if (joined.includes(bad)) return true;
    const badCollapsed = collapseRepeats(bad);
    if (badCollapsed.length >= 4 && collapsed.includes(badCollapsed)) return true;
  }
  for (const bad of BLOCK_WHOLE_WORD) {
    if (joined === bad || words.includes(bad)) return true;
  }
  return false;
}

// Trim, collapse spaces, drop control and invisible characters, cap at 15.
function cleanNickname(raw, maxLen = 15) {
  const s = String(raw == null ? '' : raw)
    .normalize('NFKC')
    .replace(new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202f\\u2060-\\u206f\\ufeff]', 'g'), '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(s).slice(0, maxLen).join('').trim();
}

module.exports = { isRude, cleanNickname };
