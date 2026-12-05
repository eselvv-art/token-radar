// Token Radar's dashboard, written for this entry.
//
// It reads window.RADAR (data.js, written beside dashboard/ by main.ts) and renders the ranked
// board as a plain static page: a filterable, sortable table, a live-token view set apart from
// the ranking, and a per-protocol sheet with the model's own arithmetic and the protocol's farm
// plan. Nothing is fetched and nothing leaves the page: every number on screen comes from data.js.
//
// The farm plan is rebuilt here from the same derivation main.ts writes into board.json —
// category picks the action, chains pick where it repeats, TVL picks the size, age picks the
// hold — so the sheet a reader opens shows the same seven steps the board carries.

(function () {
  'use strict';

  var DATA = window.RADAR;
  var root = document.getElementById('board');
  if (!DATA || !root) return;

  // What the reader is looking at right now. The hash keeps q, category and the open protocol,
  // so a filtered view or a detail sheet can be linked to.
  var view = {
    q: '',
    category: 'all',
    chain: 'all',
    segment: 'all',
    tab: 'pre-token',
    sortKey: 'implied',
    sortDown: true,
    open: null,
  };

  var moneyFmt = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });

  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return moneyFmt.format(n);
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function ageLabel(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  function chainLabel(chains) {
    if (!chains || chains.length === 0) return 'an unnamed chain';
    return chains.slice(0, 2).join(', ');
  }

  // --- the model, again, so the page can check the board's numbers -------------------------
  // The same arithmetic main.ts runs: growth clamped, maturity rising with age (an unknown age
  // read as one year), 2% per extra chain up to six, and the category adjustment.
  function categoryBoost(category) {
    var c = (category || '').toLowerCase();
    if (c === 'dexs' || c === 'lending') return 1.08;
    if (c === 'yield' || c === 'yield aggregator') return 1.06;
    if (c === 'derivatives' || c === 'rwa') return 1.04;
    return 1;
  }

  function recompute(row, model) {
    var raw = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity =
      model.maturity_floor +
      (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var breadth =
      1 + model.breadth_step * Math.min(Math.max((row.chains || []).length - 1, 0), model.breadth_max_chains);
    return Math.max(
      1,
      Math.round(row.tvl_usd * model.base_multiple * growthMult * maturity * breadth * categoryBoost(row.category)),
    );
  }

  // --- the farm plan, again, so the detail sheet matches board.json -------------------------
  function stakeSize(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }

  function holdLength(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  function coreAction(p, stake, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) {
      return 'Lend $' + stake + ' of USDC into ' + name + ' on ' + chain + ' and leave the supply in place.';
    }
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) {
      return 'Add $' + stake + ' of liquidity to ' + name + "'s deepest pool on " + chain + ' and leave it there.';
    }
    if (c.indexOf('bridge') >= 0) {
      return 'Move $' + stake + ' of USDC onto ' + chain + ' using ' + name + ', then put the bridged funds to work inside its app.';
    }
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) {
      return 'Stake $' + stake + " of the chain's native staking asset through " + name + ' and hold on to the receipt.';
    }
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) {
      return 'Post $' + stake + ' of USDC as margin on ' + name + ' and open a single small hedged trade.';
    }
    if (c.indexOf('prediction') >= 0) {
      return 'Back one market on ' + name + ' with $' + stake + ' and keep the position open.';
    }
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) {
      return 'Put $' + stake + ' into a ' + name + ' vault on ' + chain + ' and hold the vault shares.';
    }
    if (c.indexOf('stable') >= 0) {
      return 'Mint or lock $' + stake + ' of the stable asset through ' + name + ' on ' + chain + '.';
    }
    if (c.indexOf('rwa') >= 0) {
      return "Mint $" + stake + " of the protocol's yield-bearing asset on " + chain + ' and hold it.';
    }
    if (c.indexOf('insurance') >= 0) {
      return 'Buy $' + stake + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    }
    return 'Place $' + stake + ' of USDC into ' + name + ' on ' + chain + ' and leave the position running.';
  }

  function planLine(action, cost, time) {
    var line = action + ' Cost: ' + cost + '. Time: ' + time + '.';
    if (line.length > 600) line = line.slice(0, 596) + '...';
    if (line.length < 20) line = line + " Check the protocol's own page before you move anything.";
    return line;
  }

  function planFor(p) {
    var chain = p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
    var second = p.chains && p.chains.length > 1 ? p.chains[1] : null;
    var stake = stakeSize(p);
    var hold = holdLength(p.age_days);
    var gas = stake >= 150 ? 8 : 4;
    return [
      planLine(
        'Open a brand-new wallet for this farm only, fund it with just what you plan to use, and store its recovery phrase somewhere offline.',
        'less than $3 in gas for the first transfer',
        '5 minutes',
      ),
      planLine(coreAction(p, stake, chain), '$' + stake + ' of capital and about $' + gas + ' of gas', '15 minutes to set up'),
      planLine(
        second === null
          ? 'Do the same thing once more a week later, with a smaller amount, so the wallet shows repeated use.'
          : 'Do the same thing on ' + second + ' as well, so the wallet shows activity on more than one chain.',
        'about $2 of gas',
        '10 minutes',
      ),
      planLine(
        'Do one qualifying action each week: a deposit, a borrow, a swap or a vote.',
        'about $2 of gas a week',
        '10 minutes a week',
      ),
      planLine(
        'Leave the position in place for at least ' + hold + ' days, so the activity lands in more than one snapshot.',
        'the $' + stake + ' stays in the position',
        hold + ' days',
      ),
      planLine(
        'Before withdrawing, open the protocol\u2019s own points or rewards page and claim only through a link it publishes itself.',
        'nothing to check, and never pay to claim',
        '10 minutes',
      ),
      planLine(
        'Treat this as a farm, not a promise: ' + p.name + ' has issued no token, so only risk money you can afford to lose, and check the contract risk first.',
        'nothing but the log',
        '5 minutes',
      ),
    ];
  }

  // --- hash -------------------------------------------------------------------------------
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    var q = params.get('q');
    var category = params.get('category');
    var p = params.get('p');
    if (q !== null) view.q = q;
    if (category !== null) view.category = category;
    if (p !== null) view.open = p;
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.open) params.set('p', view.open);
    var next = params.toString();
    var url = next ? '#' + next : window.location.pathname + window.location.search;
    window.history.replaceState(null, '', url);
  }

  // --- filtering and sorting ----------------------------------------------------------------
  function visibleRows() {
    var q = view.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (view.category !== 'all' && (r.category || 'Other') !== view.category) return false;
      if (view.chain !== 'all' && (r.chains || []).indexOf(view.chain) < 0) return false;
      if (view.segment === 'watchlist' && r.tvl_usd < DATA.floor_usd) return false;
      if (view.segment === 'early' && r.tvl_usd >= DATA.floor_usd) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function orderedRows(list) {
    var key = view.sortKey;
    var dir = view.sortDown ? -1 : 1;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') {
        av = a.name.toLowerCase();
        bv = b.name.toLowerCase();
      } else if (key === 'tvl') {
        av = a.tvl_usd;
        bv = b.tvl_usd;
      } else if (key === 'growth') {
        av = a.change_7d === null ? -Infinity : a.change_7d;
        bv = b.change_7d === null ? -Infinity : b.change_7d;
      } else if (key === 'age') {
        av = a.age_days === null ? Infinity : a.age_days;
        bv = b.age_days === null ? Infinity : b.age_days;
      } else {
        av = a.implied_value_usd;
        bv = b.implied_value_usd;
      }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // --- pieces of the page -------------------------------------------------------------------
  function introHtml() {
    var top = DATA.rows[0];
    var floorM = Math.round(DATA.floor_usd / 1e6);
    return (
      '<section class="intro">' +
      '<div class="intro-copy">' +
      '<h1>' + DATA.watchlist_size + ' watchlist protocols, ranked by implied value</h1>' +
      '<p>The watchlist is the floor: every protocol with at least $' + floorM + 'M of TVL and no token on record. ' +
      'The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor. ' +
      'Implied value is a model, not a promise.</p>' +
      '<p class="pick">Top pick: ' + (top ? esc(top.name) + ' at ' + money(top.implied_value_usd) + ' implied value on ' + money(top.tvl_usd) + ' TVL.' : 'n/a') + '</p>' +
      '</div>' +
      '<dl class="stats">' +
      '<div><dt>Watchlist covered</dt><dd>' + DATA.watchlist_size + ' / ' + DATA.watchlist_size + '</dd></div>' +
      '<div><dt>Pre-token rows scored</dt><dd>' + DATA.board_size + '</dd></div>' +
      '<div><dt>Early rows below the floor</dt><dd>' + DATA.early_size + '</dd></div>' +
      '<div><dt>Live-token protocols set aside</dt><dd>' + DATA.live_size + '</dd></div>' +
      '</dl>' +
      '</section>'
    );
  }

  function optionList(values, current, allLabel) {
    var out = '<option value="all"' + (current === 'all' ? ' selected' : '') + '>' + esc(allLabel) + '</option>';
    values.forEach(function (v) {
      out += '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
    });
    return out;
  }

  function controlsHtml() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(
      new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, [])),
    ).sort();
    var count =
      view.tab === 'pre-token' ? visibleRows().length + ' rows shown' : DATA.live.length + ' live-token protocols';
    return (
      '<div class="controls">' +
      '<div class="field"><label for="q">Search</label>' +
      '<input type="search" id="q" placeholder="Search name, category or chain" value="' + esc(view.q) + '" aria-label="Search the board"></div>' +
      '<div class="field"><label for="category">Category</label>' +
      '<select id="category" aria-label="Filter by category">' + optionList(categories, view.category, 'All categories') + '</select></div>' +
      '<div class="field"><label for="chain">Chain</label>' +
      '<select id="chain" aria-label="Filter by chain">' + optionList(chains, view.chain, 'All chains') + '</select></div>' +
      '<div class="field"><label for="segment">Segment</label>' +
      '<select id="segment" aria-label="Filter by segment">' +
      '<option value="all"' + (view.segment === 'all' ? ' selected' : '') + '>Watchlist + early</option>' +
      '<option value="watchlist"' + (view.segment === 'watchlist' ? ' selected' : '') + '>Watchlist only ($50M+ TVL)</option>' +
      '<option value="early"' + (view.segment === 'early' ? ' selected' : '') + '>Early radar only (below $50M)</option>' +
      '</select></div>' +
      '<div class="field"><span class="field-label">Token status</span>' +
      '<div class="tabs" role="group" aria-label="Token status">' +
      '<button type="button" data-tab="pre-token" aria-pressed="' + (view.tab === 'pre-token') + '">Pre-token</button>' +
      '<button type="button" data-tab="live" aria-pressed="' + (view.tab === 'live') + '">Live token</button>' +
      '</div></div>' +
      '<span class="count">' + esc(count) + '</span>' +
      '</div>'
    );
  }

  function sortButton(key, label) {
    var arrow = view.sortKey === key ? (view.sortDown ? ' \u25bc' : ' \u25b2') : '';
    return '<button type="button" data-sort="' + key + '">' + esc(label) + esc(arrow) + '</button>';
  }

  function boardHtml() {
    var list = orderedRows(visibleRows());
    if (list.length === 0) {
      return (
        '<div class="card"><div class="empty">' +
        '<h2>No protocol matches that filter</h2>' +
        '<p>Clear the search or pick another category to see the board again.</p>' +
        '<button class="button primary" type="button" data-clear-filters>Clear filters</button>' +
        '</div></div>'
      );
    }
    var top = list[0].implied_value_usd || 1;
    var rows = list
      .map(function (r) {
        var growth = r.change_7d === null ? 'n/a' : pct(r.change_7d);
        var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
        var width = Math.max(3, Math.round((r.implied_value_usd / top) * 100));
        return (
          '<tr data-slug="' + esc(r.slug) + '" data-open="' + esc(r.slug) + '"' + (view.open === r.slug ? ' class="selected"' : '') + ' tabindex="0">' +
          '<td class="num">' + r.rank + '</td>' +
          '<td><div class="name"><b>' + esc(r.name) + '</b>' +
          '<span class="sub">' + esc(r.category || 'Other') + ' on ' + esc(chainLabel(r.chains)) + '</span></div></td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num ' + growthClass + '">' + growth + '</td>' +
          '<td class="num">' + ageLabel(r.age_days) + '</td>' +
          '<td><div class="implied"><div class="bar" aria-hidden="true"><i style="width:' + width + '%"></i></div>' +
          '<span class="num">' + money(r.implied_value_usd) + '</span></div></td>' +
          '<td><span class="status">no token</span></td>' +
          '</tr>'
        );
      })
      .join('');
    return (
      '<div class="card"><div class="table-wrap"><table>' +
      '<caption class="sub">Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.</caption>' +
      '<thead><tr>' +
      '<th scope="col">' + sortButton('implied', 'Rank') + '</th>' +
      '<th scope="col">' + sortButton('name', 'Protocol') + '</th>' +
      '<th scope="col">' + sortButton('tvl', 'TVL') + '</th>' +
      '<th scope="col">' + sortButton('growth', '7d') + '</th>' +
      '<th scope="col">' + sortButton('age', 'Age') + '</th>' +
      '<th scope="col">' + sortButton('implied', 'Implied value') + '</th>' +
      '<th scope="col">Token</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>'
    );
  }

  function liveHtml() {
    var rows = DATA.live
      .map(function (r) {
        return (
          '<tr>' +
          '<td class="num">live</td>' +
          '<td><div class="name"><b>' + esc(r.name) + '</b>' +
          '<span class="sub">' + esc(r.category || 'Other') + ' on ' + esc(chainLabel(r.chains)) + '</span></div></td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</td>' +
          '<td class="num">' + money(r.mcap_usd) + '</td>' +
          '<td><span class="status">already trades</span></td>' +
          '</tr>'
        );
      })
      .join('');
    return (
      '<div class="card"><div class="table-wrap"><table>' +
      '<caption class="sub">Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.</caption>' +
      '<thead><tr><th scope="col">Status</th><th scope="col">Protocol</th><th scope="col">TVL</th>' +
      '<th scope="col">7d</th><th scope="col">Market cap</th><th scope="col">Token</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div></div>'
    );
  }

  function modelHtml() {
    var m = DATA.model;
    return (
      '<section class="card model">' +
      '<h2>How implied value is computed</h2>' +
      '<p class="sub">Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.</p>' +
      '<p class="formula">implied = round( tvl_usd \u00d7 ' + m.base_multiple + ' \u00d7 (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 \u00d7 ' + m.growth_weight + ') \u00d7 (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' \u00d7 ' + m.maturity_range + ') \u00d7 breadth \u00d7 category )</p>' +
      '<p class="sub">Breadth adds ' + m.breadth_step * 100 + '% per extra chain, up to ' + m.breadth_max_chains + ' extra chains. ' +
      'Category adds 8% for Dexs and Lending, 6% for Yield, 4% for Derivatives and RWA, and nothing for the rest.</p>' +
      '<p class="sub">TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. ' +
      'The early radar is every pre-token protocol below the watchlist floor, by TVL, and the live-token protocols are set aside with their market caps shown.</p>' +
      '</section>'
    );
  }

  // --- the detail sheet ---------------------------------------------------------------------
  var sheet = document.createElement('dialog');
  sheet.className = 'sheet';
  sheet.id = 'detail';
  sheet.setAttribute('aria-labelledby', 'detail-title');
  sheet.addEventListener('close', function () {
    view.open = null;
    writeHash();
  });

  function openSheet(slug) {
    var row = null;
    DATA.rows.forEach(function (r) {
      if (r.slug === slug) row = r;
    });
    if (!row) return;
    view.open = slug;
    writeHash();
    var again = recompute(row, DATA.model);
    var agrees = again === row.implied_value_usd;
    var steps = planFor(row);
    var stepsHtml = steps
      .map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return '<li><b>' + esc(action) + '</b><span class="cost">' + esc(tail) + '</span></li>';
      })
      .join('');
    sheet.innerHTML =
      '<div class="sheet-head"><div>' +
      '<span class="wordmark">Rank ' + row.rank + ' of ' + DATA.board_size + '</span>' +
      '<h2 id="detail-title">' + esc(row.name) + '</h2>' +
      '<p class="sub">' + esc(row.category || 'Other') + ' on ' + esc((row.chains || []).join(', ') || 'an unnamed chain') + '</p>' +
      '</div>' +
      '<button class="close" type="button" aria-label="Close details" data-close>Close</button></div>' +
      '<section class="sheet-section"><h3>Implied value</h3>' +
      '<dl class="equation">' +
      '<div><dt>TVL</dt><dd class="num">' + money(row.tvl_usd) + '</dd></div>' +
      '<div><dt>Seven-day growth</dt><dd class="num">' + pct(row.change_7d) + '</dd></div>' +
      '<div><dt>Age with no token</dt><dd class="num">' + ageLabel(row.age_days) + '</dd></div>' +
      '<div><dt>Growth multiplier</dt><dd class="num">' + row.growth_multiplier + '</dd></div>' +
      '<div><dt>Maturity multiplier</dt><dd class="num">' + row.maturity_multiplier + '</dd></div>' +
      '<div><dt>Breadth multiplier</dt><dd class="num">' + row.breadth_multiplier + '</dd></div>' +
      '<div><dt>Category multiplier</dt><dd class="num">' + row.category_multiplier + '</dd></div>' +
      '<div><dt>Implied value</dt><dd class="num">' + money(row.implied_value_usd) + '</dd></div>' +
      '</dl>' +
      '<p class="sub">Model ' + esc(DATA.model_version) + ': the same function scores every protocol. The page recomputes this row as ' + money(again) +
      (agrees ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') +
      ' This is an estimate, not a price.</p></section>' +
      '<section class="sheet-section"><h3>Farm plan</h3><ol class="steps">' + stepsHtml + '</ol></section>';
    if (typeof sheet.showModal === 'function') {
      if (!sheet.open) sheet.showModal();
    } else {
      sheet.setAttribute('open', '');
    }
  }

  // --- render and events --------------------------------------------------------------------
  function paint() {
    root.innerHTML =
      '<div class="wrap">' +
      introHtml() +
      controlsHtml() +
      (view.tab === 'pre-token' ? boardHtml() : liveHtml()) +
      (view.tab === 'pre-token' ? modelHtml() : '') +
      '</div>';
    root.setAttribute('aria-busy', 'false');
    if (!sheet.isConnected) root.appendChild(sheet);
    if (view.open) openSheet(view.open);
  }

  root.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'q') {
      view.q = e.target.value;
      writeHash();
      paint();
      var box = document.getElementById('q');
      if (box) {
        box.focus();
        box.setSelectionRange(box.value.length, box.value.length);
      }
    }
  });

  root.addEventListener('change', function (e) {
    var t = e.target;
    if (!t) return;
    if (t.id === 'category') {
      view.category = t.value;
      writeHash();
      paint();
    } else if (t.id === 'chain') {
      view.chain = t.value;
      writeHash();
      paint();
    } else if (t.id === 'segment') {
      view.segment = t.value;
      writeHash();
      paint();
    }
  });

  root.addEventListener('click', function (e) {
    var t = e.target;
    if (!t) return;
    var tabBtn = t.closest ? t.closest('[data-tab]') : null;
    if (tabBtn) {
      view.tab = tabBtn.getAttribute('data-tab');
      paint();
      return;
    }
    var sortBtn = t.closest ? t.closest('[data-sort]') : null;
    if (sortBtn) {
      var key = sortBtn.getAttribute('data-sort');
      if (view.sortKey === key) view.sortDown = !view.sortDown;
      else {
        view.sortKey = key;
        view.sortDown = true;
      }
      paint();
      return;
    }
    if (t.closest && t.closest('[data-clear-filters]')) {
      view.q = '';
      view.category = 'all';
      writeHash();
      paint();
      return;
    }
    if (t.closest && t.closest('[data-close]')) {
      sheet.close();
      return;
    }
    var rowEl = t.closest ? t.closest('[data-open]') : null;
    if (rowEl) openSheet(rowEl.getAttribute('data-open'));
  });

  root.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.getAttribute && e.target.getAttribute('data-open')) {
      e.preventDefault();
      openSheet(e.target.getAttribute('data-open'));
    }
  });

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && sheet.open) sheet.close();
  });

  readHash();
  paint();
})();
