/* A single self-contained admin page. It fetches the same route as JSON with
   the password header; nothing is stored except the password in sessionStorage. */
export function adminPage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>Love — private log</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #16141a; color: #efeaf2; font: 13px/1.55 ui-sans-serif, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 1080px; margin: 0 auto; padding: 32px 20px 64px; }
  h1 { font-size: 20px; margin: 0 0 2px; letter-spacing: -0.02em; }
  .sub { color: #9a93a3; font-size: 12px; margin: 0 0 22px; }
  .card { background: #1e1b23; border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 16px; }
  .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  input { flex: 1 1 220px; background: #14121a; border: 1px solid rgba(255,255,255,0.14); border-radius: 8px; padding: 9px 11px; color: inherit; font: inherit; }
  button { background: #d9b48a; color: #221a12; border: 0; border-radius: 8px; padding: 9px 16px; font: inherit; font-weight: 600; cursor: pointer; }
  button.ghost { background: transparent; border: 1px solid rgba(255,255,255,0.16); color: inherit; font-weight: 500; }
  button:disabled { opacity: .55; cursor: default; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin: 18px 0 24px; }
  .stat { background: #1e1b23; border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; padding: 12px 14px; }
  .stat b { display: block; font-size: 22px; letter-spacing: -0.02em; }
  .stat span { color: #9a93a3; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: #9a93a3; margin: 26px 0 8px; }
  .wrap { overflow-x: auto; border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; }
  table { border-collapse: collapse; width: 100%; font-size: 12px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.06); white-space: nowrap; }
  th { color: #9a93a3; font-weight: 500; background: #1b1821; position: sticky; top: 0; }
  td.dim { color: #a49dab; }
  .pass { color: #7ee2a0; }
  .soft { color: #ffd479; }
  .fail { color: #b3aab9; }
  .msg { color: #ffb4a9; font-size: 12px; margin-top: 10px; min-height: 18px; }
  .hint { color: #7d7583; font-size: 11px; margin-top: 14px; }
  .hide { display: none; }
</style>
</head>
<body>
<main>
  <h1>Love — private log</h1>
  <p class="sub">Anonymous visits, every name attempt, and the counts. Passwords never leave this tab.</p>

  <div class="card" id="login">
    <div class="row">
      <input id="password" type="password" placeholder="Admin password" autocomplete="current-password" />
      <button id="unlock">Unlock</button>
    </div>
    <p class="msg" id="loginMsg"></p>
  </div>

  <div id="dash" class="hide">
    <div class="row" style="justify-content:space-between;margin-bottom:14px">
      <button class="ghost" id="refresh">Refresh</button>
      <button class="ghost" id="lock">Lock</button>
    </div>
    <div class="stats" id="stats"></div>
    <h2>Name attempts</h2>
    <div class="wrap"><table id="attempts"></table></div>
    <h2>Visits &amp; app opens</h2>
    <div class="wrap"><table id="visits"></table></div>
    <p class="hint" id="meta"></p>
  </div>
</main>
<script>
  var password = sessionStorage.getItem('love-admin') || '';
  var $ = function (id) { return document.getElementById(id); };

  function cell(row, text, cls) {
    var td = document.createElement('td');
    td.textContent = text == null ? '' : String(text);
    if (cls) td.className = cls;
    row.appendChild(td);
    return td;
  }

  function table(id, columns, rows, render) {
    var el = $(id);
    el.textContent = '';
    var head = document.createElement('tr');
    columns.forEach(function (c) { var th = document.createElement('th'); th.textContent = c; head.appendChild(th); });
    el.appendChild(head);
    if (!rows.length) {
      var tr = document.createElement('tr');
      var td = document.createElement('td');
      td.colSpan = columns.length;
      td.className = 'dim';
      td.textContent = 'Nothing yet.';
      tr.appendChild(td);
      el.appendChild(tr);
      return;
    }
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      render(tr, r);
      el.appendChild(tr);
    });
  }

  function when(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return iso; }
  }

  function whereText(r) {
    if (r.place) return r.place;
    return [r.city, r.region, r.country].filter(function (v) { return v && v !== 'unknown'; }).join(', ') || '—';
  }

  /* A precise fix carries coordinates, so the row gets a map link and the
     accuracy in metres; the coarser IP city is shown as it always was. */
  function whereCell(tr, r) {
    var td = cell(tr, whereText(r), 'dim');
    if (r.lat != null && r.lng != null) {
      var link = document.createElement('a');
      link.href = 'https://www.google.com/maps?q=' + encodeURIComponent(Number(r.lat) + ',' + Number(r.lng));
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      link.textContent = ' · map';
      link.style.color = '#d9b48a';
      link.style.textDecoration = 'none';
      if (r.accuracy != null) link.title = 'accurate to about ' + r.accuracy + ' m';
      td.appendChild(link);
    }
    return td;
  }

  function paint(data) {
    $('login').classList.add('hide');
    $('dash').classList.remove('hide');

    var stats = [
      ['Visits', data.stats.visits],
      ['Unique visitors', data.stats.visitors],
      ['Name attempts', data.stats.attempts],
      ['Matches', data.stats.matches],
      ['Soft checks', data.stats.soft]
    ];
    $('stats').textContent = '';
    stats.forEach(function (pair) {
      var box = document.createElement('div');
      box.className = 'stat';
      var b = document.createElement('b'); b.textContent = pair[1];
      var s = document.createElement('span'); s.textContent = pair[0];
      box.appendChild(b); box.appendChild(s);
      $('stats').appendChild(box);
    });

    table('attempts', ['When', 'Typed', 'Normalised', 'Decision', 'Conf.', 'Where', 'Device', 'Judge'], data.attempts, function (tr, r) {
      cell(tr, when(r.at), 'dim');
      cell(tr, r.typed);
      cell(tr, r.normalized, 'dim');
      cell(tr, r.decision, r.decision);
      cell(tr, Math.round((r.confidence || 0) * 100) + '%');
      whereCell(tr, r);
      cell(tr, r.device, 'dim');
      cell(tr, r.judge || '—', 'dim');
    });

    var feed = data.visits.map(function (v) { return Object.assign({}, v, { kind: v.kind || 'visit' }); })
      .concat(data.events.map(function (e) { return Object.assign({}, e, { kind: e.kind === 'app' ? 'app: ' + e.app : e.kind }); }))
      .sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); })
      .slice(0, 200);

    table('visits', ['When', 'Event', 'Where', 'Device', 'Visitor'], feed, function (tr, r) {
      cell(tr, when(r.at), 'dim');
      cell(tr, r.kind);
      whereCell(tr, r);
      cell(tr, r.device, 'dim');
      cell(tr, String(r.visitorId || '').slice(0, 8), 'dim');
    });

    var meta = 'store: ' + data.store + ' · telegram: ' + (data.telegram ? 'on' : 'not configured') +
      ' · transcripts: ' + (data.transcripts ? 'on' : 'off') + ' · target names configured: ' + (data.targetConfigured ? 'yes' : 'no');
    if (data.env) {
      meta += ' · aliases: ' + data.env.aliases + ' · voice text: ' + (data.env.liveMessage ? 'own' : 'page text');
      meta += data.env.missing && data.env.missing.length
        ? ' · missing: ' + data.env.missing.join(', ')
        : ' · every love variable detected';
    }
    $('meta').textContent = meta;
  }

  function load() {
    if (!password) return;
    $('loginMsg').textContent = '';
    fetch(location.pathname, { headers: { 'x-love-admin-password': password, Accept: 'application/json' }, cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401) { sessionStorage.removeItem('love-admin'); password = ''; throw new Error('Wrong password.'); }
        if (!res.ok) throw new Error('Could not load the log (HTTP ' + res.status + ').');
        return res.json();
      })
      .then(function (data) { sessionStorage.setItem('love-admin', password); paint(data); })
      .catch(function (error) { $('login').classList.remove('hide'); $('dash').classList.add('hide'); $('loginMsg').textContent = error.message; });
  }

  $('unlock').addEventListener('click', function () { password = $('password').value; load(); });
  $('password').addEventListener('keydown', function (e) { if (e.key === 'Enter') { password = $('password').value; load(); } });
  $('refresh').addEventListener('click', load);
  $('lock').addEventListener('click', function () { sessionStorage.removeItem('love-admin'); password = ''; location.reload(); });

  if (password) load();
</script>
</body>
</html>`
}
