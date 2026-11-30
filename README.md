# Mctaba Blitz

A live multiplayer quiz game for the classroom. You share the **host screen** on
Google Meet; students join on their phones or laptops with a **game PIN**, a
nickname and a cute avatar, then race to tap the right answer.

**Live game:**

- Host screen (teacher): <https://mctaba-blitz.onrender.com/host>
- Players join at: <https://mctaba-blitz.onrender.com>

The live link runs on Render's free plan. It sleeps after about 15 minutes with
no visitors and takes up to a minute to wake, so open the host screen a few
minutes before class. Every push to `main` redeploys it and ends any game in
progress, so don't push during a class.

When you run it yourself, the host screen is at `/host` and players join at `/`.

Everything lives in the server's memory. There are no accounts, no emails and no
tracking. The game only ever knows a nickname, an avatar and the answers, and
they are gone when the server stops (download the results CSV to keep scores).

## 1. Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
```

```bash
npm start
```

Then open <http://localhost:3000/host> on your laptop.

To use another port: `PORT=4000 npm start`.

## 2. Let students at home join

`localhost` only works on your own laptop. Students on other networks need a
public link. Pick **one** of the two options below.

Whichever you choose, **open the host screen through the public link too**
(for example `https://something.trycloudflare.com/host`). The join address and
QR code shown in the lobby are taken from the address in your browser.

### Option A: a free tunnel (quickest, nothing to deploy)

Keep `npm start` running, and in a second terminal run one of these.

**cloudflared** (no account needed). Install it from
<https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/>, then:

```bash
cloudflared tunnel --url http://localhost:3000
```

It prints a link like `https://random-words.trycloudflare.com`.

**ngrok** (free account needed). Install it from <https://ngrok.com/download>,
add your auth token once as their site explains, then:

```bash
ngrok http 3000
```

It prints a `https://....ngrok-free.app` link. Free ngrok shows visitors a
one-time "Visit site" page first; students just tap the button.

The tunnel link changes each time you start the tunnel, and it stops working
when you close the terminal or your laptop sleeps.

### Option B: deploy it free (a link that stays the same)

Put this folder in a GitHub repository first.

**Render**

1. Go to <https://render.com>, choose **New > Blueprint** and pick your
   repository. The included `render.yaml` sets everything up.
   (Or choose **New > Web Service** with build command `npm install` and start
   command `npm start`.)
2. Use the `https://your-name.onrender.com` link it gives you.

Free Render services go to sleep after about 15 minutes with no visitors and
take up to a minute to wake. Open your `/host` link a few minutes before class.

**Railway**

1. Go to <https://railway.app>, choose **New Project > Deploy from GitHub repo**
   and pick your repository. Railway detects Node and runs `npm start`.
2. In the service's **Settings > Networking**, click **Generate Domain**.

Railway's free allowance is a small trial credit, so check it still covers you.

On any host: run **one instance only** (games are kept in memory), and remember
that a restart or redeploy ends any game in progress.

## 3. Write a question file

Upload a `.csv` or `.json` file on the host screen, or paste CSV text. The game
checks the file, shows a preview with any problems marked, and lets you edit,
reorder, add and delete questions before you start. Your last quiz is remembered
in your browser, and you can download it as JSON.

Ready-made files are in `public/samples/` (also downloadable from the host
screen):

- `internet-memes-quiz.csv` and `.json`: questions about famous internet memes (Doge, Grumpy Cat, Rickrolling, Moo Deng, the Drake two-panel meme and more). The photos are freely licensed ones from Wikimedia Commons, credited in `public/samples/memes/internet/CREDITS.md`. Famous meme images that are someone's copyrighted photo or video still are not included; the Drake-style picture is our own drawing of that layout.
- `meme-quiz.csv` and `.json`: 10 fun animal questions, each with an original meme or animated GIF (in `public/samples/memes/`)
- `general-knowledge-quiz.csv` and `.json`: 10 fun general knowledge questions, with pictures and two double-points questions
- `mctaba-blitz-questions.csv` and `.json`: the 15 bootcamp questions (Days 15 to 21)
- `mctaba-blitz-template.csv`: a blank template

### CSV

| Column | What goes in it |
| --- | --- |
| `question` | The question, 120 characters at most |
| `answer_a` to `answer_d` | Up to four answers, 75 characters each. Leave c and d empty for true or false. |
| `correct` | The letter of the right answer: A, B, C or D |
| `time_limit` | Seconds to answer. Leave empty for 20. |
| `double` | Optional. Write `yes` to make it a double-points question. |
| `image` | Optional. A picture, GIF or meme to show with the question (see below). |

```csv
question,answer_a,answer_b,answer_c,answer_d,correct,time_limit,double,image
What is iteration?,Doing everything at once,"Improving in rounds, one change at a time",Starting again from zero,Copying a friend,B,20,,
Which animal is the fastest on land?,A lion,An ostrich,A cheetah,A matatu in traffic,C,15,yes,cheetah.gif
The sky is blue.,True,False,,,A,10,,
```

The last two columns are optional, so older files without them still load.

Put quotes around any answer that has a comma in it. The easy way to make a
quiz: open the template in Google Sheets, fill in the rows, then
**File > Download > Comma-separated values**. You can also copy the rows in
Sheets and paste them straight into the host screen.

### Pictures, GIFs and memes

Every question can have one picture. There are three ways to add it:

1. **Upload files with the CSV.** Write the file name in the `image` column
   (for example `cheetah.gif`), then choose the CSV and the picture files
   together on the host screen, or drag them all in at once. You can also add
   the pictures later; they attach to the questions that name them.
2. **Add it in the editor.** Click **Edit** on a question, then
   **Add a picture or GIF**.
3. **Use a link.** Put an `https://` picture link in the `image` column or in
   the editor.

Uploaded pictures can be PNG, JPG, GIF or WebP, up to 4 MB each. Big photos are
shrunk automatically so they load fast on phones; GIFs are kept as they are so
they still move. Uploaded pictures are stored in your browser until you open a
lobby, then held in the game server's memory for that game only.

Prefer uploading over links. With a link, every player's device fetches the
picture straight from that other website, so that site sees their visit, and
some sites block pictures used this way.

**Download as JSON** saves the whole quiz in one file with its uploaded
pictures inside, so you can load it on another computer.

### Double points

Mark a question `yes` in the `double` column, or tick **Double points** in the
editor. The big screen and the phones announce it before the question starts.

### JSON

`correct` is the position of the right answer, counting from 0. `double` and
`image` are optional.

```json
[
  {
    "question": "Which animal is the fastest on land?",
    "answers": ["A lion", "An ostrich", "A cheetah", "A matatu in traffic"],
    "correct": 2,
    "time_limit": 15,
    "double": true,
    "image": "https://example.org/cheetah.gif"
  }
]
```

### What the preview checks

- Red, must fix before starting: missing question text, a missing answer, fewer
  than two answers, no correct answer, a time limit outside 5 to 300 seconds.
- Red too: a picture link that does not start with `https://`.
- Yellow, allowed but worth a look: a question over 120 characters or an answer
  over 75 (hard to read on a shared screen), or a picture file that is named in
  the CSV but not added yet (the question plays without it).

## 4. Play

1. Open `/host`, load your questions, check the preview, click **Open the lobby**.
2. Share the host screen on Meet. Students go to the join address (or scan the
   QR code) and enter the PIN, a nickname and an avatar.
3. Click **Start**. Each round goes: question, answer reveal with a bar chart,
   scoreboard. The question ends when everyone has answered or time runs out.
4. After the last question comes the podium, then the full ranking and the
   results page with **Download results CSV**.

Good to know:

- **Scoring.** A correct answer earns up to 1000 points, more when faster:
  `round(1000 * (1 - (time_taken / time_limit) / 2))`. Wrong or no answer earns 0.
  A double-points question pays twice that, so up to 2000.
  From the 3rd correct answer in a row, each one earns a +100 streak bonus
  (switch it off with the **Streak bonus** tick box before you start). The
  bonus stays +100 on double-points questions. Ties are broken by the lowest
  total answer time.
- **The last question skips the scoreboard** and goes straight to the podium, so
  the winners stay a surprise. Phones show final places once the podium has
  finished on the big screen.
- **Refreshing is safe.** A player who refreshes or drops comes back with the
  same nickname, avatar and score. You can refresh the host screen too. A player
  whose phone forgot them can get back in by typing the same nickname, as long
  as nobody is using it at that moment.
- **Late joiners** can enter the PIN mid-game. They score 0 for the questions
  they missed.
- **Removing a player.** Hover over an avatar in the lobby and click the ✕, or
  use the 👥 button at the top at any time. A removed nickname cannot rejoin
  that game.
- **Nicknames** are 15 characters at most, must be unique, and rude words are
  refused. The filter is a simple word list in `lib/nicknames.js`; add your own
  words there. The join screen reminds players to use their maker name, never
  their real name.
- **Sound and music.** The background music is the track in `public/audio/`
  (`game-music.mp3` for the host screen and a smaller `game-music-small.mp3`
  for phones). To change the music, replace those two files and keep the names.
  It plays in the lobby, during questions (a little faster in the last 5
  seconds) and on the scoreboard. Sound effects are generated in the browser.
  Use the **Music** and **Sound** buttons at the top of the host screen to
  switch either off. To let students hear the host on Meet, share the browser
  **tab** with audio rather than the whole screen.
- **Phone sounds.** Phones play the same music plus a few short effects (answer
  locked in, right, wrong, final place). Sound starts after the player's first
  tap, which is a rule phone browsers set. Each player can switch it all off
  with the speaker button at the top of their screen.

## 5. Test it

```bash
npm test
```

This starts a real server and plays a full 15-question game with 10 simulated
players who pick different avatars and answer at different speeds. It checks the
points for every answer, streak bonuses, the scoreboard after every question,
the podium, the full ranking, the results CSV, duplicate and rude nicknames,
removing a player, a mid-game refresh, timeouts, the streak toggle, double
points and picture uploads.

### Checklist before class

- [ ] Questions load from the CSV with no errors in the preview.
- [ ] Join from your phone on mobile data (not your Wi-Fi) using the tunnel or deployed link.
- [ ] Join with 2 or 3 devices at once: avatars and nicknames show in the lobby.
- [ ] A duplicate nickname and a rude word are both refused.
- [ ] Refresh a player's page mid-game: they come back with the same score.
- [ ] The scoreboard, podium and results CSV show the right scores.
- [ ] Text on the host screen is readable when shared on Meet.

## What's in the folder

```
server.js            web server and live connections (Express + Socket.IO)
lib/game.js          game rules: flow, scoring, ranking, results CSV
lib/nicknames.js     nickname cleaning and the rude-word list
public/index.html    player screen          public/js/player.js
public/host.html     host screen            public/js/host.js
public/js/quiz.js    reads and checks question files
public/js/shared.js  avatars, answer shapes, icons, toasts, dialogs, sounds, confetti
public/css/style.css the look
public/samples/      sample quizzes, their pictures and a blank template
test/simulate.js     the 10-player test
```

Settings (environment variables): `PORT` (default 3000), `GET_READY_MS` (the
pause that shows the question before answers open, default 4000) and
`PODIUM_MS` (how long phones wait for the podium, default 10000).
