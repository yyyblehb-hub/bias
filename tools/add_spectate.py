#!/usr/bin/env python3
"""Add the spectate room button, panel, view and the event hooks to index.html."""
p = 'index.html'
s = open(p, encoding='utf-8').read()


def rep(old, new, n=1):
    global s
    assert s.count(old) == n, (s.count(old), old[:80])
    s = s.replace(old, new)


# 1. menu button
rep('        <button type="button" id="btn-achievements">Achievements</button>',
    '        <button type="button" id="btn-achievements">Achievements</button>\n'
    '        <button type="button" id="btn-spectate">Spectate</button>')

# 2. panel
rep('  <div class="overlay" id="set-overlay">',
    '''  <div class="overlay" id="spec-overlay">
    <div class="card">
      <h2>Spectate</h2>
      <p class="spec-hint">Create a room and send the code to a friend. Or type a friend's code to watch.</p>
      <button type="button" class="ghost" id="spec-create">Create a room</button>
      <div class="spec-code" id="spec-code">----</div>
      <form class="field" id="spec-form">
        <input id="spec-input" maxlength="4" placeholder="code" autocomplete="off" spellcheck="false" aria-label="Room code">
        <button type="submit">Watch</button>
      </form>
      <p class="spec-state" id="spec-state"></p>
    </div>
  </div>

  <div class="overlay" id="set-overlay">''')

# 3. view
rep('  <audio id="theme-track"',
    '''  <section class="spec-view" id="spec-view" aria-hidden="true">
    <button type="button" class="game-back" id="spec-back">Back</button>
    <div class="spec-head">
      <div class="spec-who" id="spec-who">waiting…</div>
      <div class="spec-live">live</div>
    </div>
    <div class="spec-stats">
      <div class="spec-stat">score<b id="spec-score">0</b></div>
      <div class="spec-stat">combo<b id="spec-combo">0</b></div>
      <div class="spec-stat">accuracy<b id="spec-acc">100.00%</b></div>
      <div class="spec-stat">health<b id="spec-health">100%</b></div>
      <div class="spec-stat">notes<b id="spec-notes">0 / 0</b></div>
    </div>
    <ol class="spec-feed" id="spec-feed"></ol>
  </section>

  <audio id="theme-track"''')

# 4. css
rep('  .game-health {',
    '''  .spec-hint {
    margin-bottom: 14px;
    color: #b9b6b0;
    font-size: clamp(12px, 0.95vw, 15px);
    text-align: center;
  }

  .spec-code {
    margin: 14px 0;
    padding: 12px;
    background: rgba(22, 20, 24, 0.9);
    border: 2px solid rgba(255, 255, 255, 0.14);
    border-radius: 9px;
    text-align: center;
    font-size: clamp(24px, 2.4vw, 34px);
    letter-spacing: 0.34em;
  }

  .spec-state {
    margin-top: 12px;
    min-height: 20px;
    color: #b9b6b0;
    font-size: clamp(12px, 0.9vw, 14px);
    text-align: center;
  }

  .spec-view {
    position: fixed;
    inset: 0;
    z-index: 12;
    display: none;
    flex-direction: column;
    gap: 14px;
    padding: 26px 34px;
    background: #050505;
    color: #f2f2f2;
    font-family: "Cinzel", "Times New Roman", serif;
  }

  .spec-view.on { display: flex; }

  .spec-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
  }

  .spec-who {
    font-size: clamp(18px, 1.9vw, 28px);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .spec-live {
    font-size: clamp(11px, 0.85vw, 13px);
    letter-spacing: 0.3em;
    text-transform: uppercase;
    color: #9db7c6;
  }

  .spec-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .spec-stat {
    flex: 1 1 150px;
    padding: 12px 14px;
    border: 1px solid rgba(242, 242, 242, 0.18);
    border-radius: 10px;
    color: #b9b6b0;
    font-size: clamp(10px, 0.8vw, 12px);
    letter-spacing: 0.18em;
    text-transform: uppercase;
  }

  .spec-stat b {
    display: block;
    margin-top: 6px;
    color: #f2f2f2;
    font-size: clamp(17px, 1.5vw, 23px);
    letter-spacing: 0.02em;
  }

  .spec-feed {
    flex: 1;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .spec-feed li {
    display: flex;
    gap: 14px;
    padding: 6px 10px;
    border-left: 3px solid rgba(242, 242, 242, 0.2);
    font-size: clamp(13px, 1vw, 16px);
    letter-spacing: 0.04em;
  }

  .spec-feed li.perfect { border-left-color: #f2f2f2; }
  .spec-feed li.great { border-left-color: #9db7c6; }
  .spec-feed li.bad { border-left-color: #6f6f6f; }
  .spec-feed li.miss { border-left-color: #4a4a4a; color: #8a8a8a; }
  .spec-feed .lane { width: 22px; font-weight: 700; }
  .spec-feed .judge { width: 92px; text-transform: uppercase; }
  .spec-feed .off { color: #8a8a8a; }

  .game-health {''')

# 5. escape closes the panel
rep('''        closeOverlay(songOverlay);
        closeOverlay(setOverlay);''',
    '''        closeOverlay(songOverlay);
        closeOverlay(specOverlay);
        closeOverlay(setOverlay);''')

# 6. module, placed before the init calls
rep('''      applyBg();
      applyGrain();
      renderBinds();
      renderSongs();''',
    '''      // ------------------------------------------------------------ spectate
      // A room is a short code on the small relay in relay/server.js. The
      // player posts one line per judgement; the watcher listens on one stream.
      var SPEC_RELAY = 'https://bias-relay.onrender.com';
      try {
        var relayArg = new URLSearchParams(location.search).get('relay');
        if (relayArg) SPEC_RELAY = relayArg.replace(/\\/+$/, '');
      } catch (e) {}
      var spec = { code: '', host: false, on: false, source: null };
      var specOverlay = document.getElementById('spec-overlay');
      var specView = document.getElementById('spec-view');
      var specCodeEl = document.getElementById('spec-code');
      var specStateEl = document.getElementById('spec-state');
      var specInput = document.getElementById('spec-input');
      var specFeed = document.getElementById('spec-feed');

      function specSet(id, text) {
        var el = document.getElementById(id);
        if (el) el.textContent = text;
      }

      function specNewCode() {
        var letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
        var out = '';
        for (var i = 0; i < 4; i++) out += letters.charAt(Math.floor(Math.random() * letters.length));
        return out;
      }

      function specSend(payload) {
        if (!spec.on || !spec.host || !spec.code) return;
        try {
          fetch(SPEC_RELAY + '/room/' + spec.code, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            keepalive: true
          }).catch(function () {});
        } catch (e) {}
      }

      function specRow(d) {
        var li = document.createElement('li');
        li.className = d.j;
        var lane = document.createElement('span');
        lane.className = 'lane';
        lane.textContent = 'DFJK'.charAt(d.lane);
        var judge = document.createElement('span');
        judge.className = 'judge';
        judge.textContent = d.j;
        var off = document.createElement('span');
        off.className = 'off';
        off.textContent = (d.off >= 0 ? '+' : '') + d.off + ' ms';
        li.appendChild(lane);
        li.appendChild(judge);
        li.appendChild(off);
        specFeed.insertBefore(li, specFeed.firstChild);
        while (specFeed.children.length > 14) specFeed.removeChild(specFeed.lastChild);
      }

      function specApply(d) {
        if (!d || !d.t) return;
        if (d.t === 'start') {
          specView.classList.add('on');
          specSet('spec-who', (d.name || 'player') + '  ' + starGlyphs(d.stars || 2));
          specSet('spec-score', '0');
          specSet('spec-combo', '0');
          specSet('spec-acc', '100.00%');
          specSet('spec-health', '100%');
          specSet('spec-notes', '0 / ' + (d.total || 0));
          specFeed.textContent = '';
          return;
        }
        if (d.t === 'hit') {
          specView.classList.add('on');
          specRow(d);
          specSet('spec-score', String(d.score));
          specSet('spec-combo', String(d.combo));
          specSet('spec-acc', Number(d.acc || 0).toFixed(2) + '%');
          specSet('spec-health', (d.health || 0) + '%');
          specSet('spec-notes', d.i + ' / ' + d.total);
          return;
        }
        if (d.t === 'end') {
          specSet('spec-notes', 'run over — ' + d.score + ' points, ' + Number(d.acc || 0).toFixed(2) + '%');
          return;
        }
        if (d.t === 'stop') specSet('spec-notes', 'the player left');
      }

      function specWatch(code) {
        spec.code = code;
        spec.host = false;
        spec.on = true;
        specView.classList.add('on');
        specSet('spec-who', 'connecting…');
        specFeed.textContent = '';
        if (spec.source) { try { spec.source.close(); } catch (e) {} }
        try {
          spec.source = new EventSource(SPEC_RELAY + '/room/' + code + '/events');
          spec.source.onmessage = function (e) {
            var ev;
            try { ev = JSON.parse(e.data); } catch (err) { return; }
            specApply(ev.d || ev);
          };
          spec.source.onerror = function () { specSet('spec-who', 'waiting for the player…'); };
        } catch (e) {
          specSet('spec-who', 'spectate is offline');
        }
      }

      document.getElementById('btn-spectate').addEventListener('click', function () {
        specStateEl.textContent = '';
        openOverlay(specOverlay);
      });

      document.getElementById('spec-create').addEventListener('click', function () {
        spec.code = specNewCode();
        spec.host = true;
        spec.on = true;
        specCodeEl.textContent = spec.code;
        specStateEl.textContent = 'room open — send this code to your friend';
      });

      document.getElementById('spec-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var code = specInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        if (code.length !== 4) { specStateEl.textContent = 'the code is 4 letters'; return; }
        closeOverlay(specOverlay);
        specWatch(code);
      });

      document.getElementById('spec-back').addEventListener('click', function () {
        spec.on = false;
        if (spec.source) { try { spec.source.close(); } catch (e) {} spec.source = null; }
        specView.classList.remove('on');
      });

      applyBg();
      applyGrain();
      renderBinds();
      renderSongs();''')

# 7. hooks
rep('''        var lastNote = run.notes[run.notes.length - 1];
        run.endAt = lastNote ? lastNote.t + lastNote.hold + 1400 : (duration || CHART.fallback);''',
    '''        var lastNote = run.notes[run.notes.length - 1];
        run.endAt = lastNote ? lastNote.t + lastNote.hold + 1400 : (duration || CHART.fallback);

        specSend({ t: 'start', name: user || 'player', stars: star, total: run.notes.length, chart: song.chart });''')

rep('''        refreshHud();
        popJudge(j.name);
        tone({ perfect: 880, great: 700, bad: 420, miss: 170 }[j.name], 0.05, 0.1);''',
    '''        refreshHud();
        popJudge(j.name);
        specSend({
          t: 'hit', lane: note.lane, j: j.name, off: Math.round(clockMs() - note.t),
          score: run.score, combo: run.combo, acc: accuracy(), health: Math.round(run.health),
          i: run.judged, total: run.notes.length
        });
        tone({ perfect: 880, great: 700, bad: 420, miss: 170 }[j.name], 0.05, 0.1);''')

rep('''        var acc = accuracy();
        var song = run.song;''',
    '''        var acc = accuracy();
        var song = run.song;
        specSend({ t: 'end', score: run.score, acc: acc, counts: run.counts, maxCombo: run.maxCombo, cleared: !!cleared });''')

rep('''        cancelAnimationFrame(runFrame);
        if (run) run.finished = true;
        gameEl.classList.remove('on');''',
    '''        cancelAnimationFrame(runFrame);
        if (run) run.finished = true;
        specSend({ t: 'stop' });
        gameEl.classList.remove('on');''')

open(p, 'w', encoding='utf-8').write(s)
print('spectate added')
