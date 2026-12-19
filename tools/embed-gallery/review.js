// Choices belong to a link format, independently of the sample recording and previewed design.
function createReview() {
  const previousKey = (item) => item.label.replace(/ · Sample$/, '') + ' · Match v2';
  const keyFor = (item) =>
    item.classic
      ? previousKey(item).replace(/v2$/, 'Classic')
      : item.matchMap
        ? previousRound
          ? previousKey(item)
          : previousKey(item).replace(/v2$/, 'v3')
        : item.concepts
          ? item.label + ' · Fable v1'
          : item.label;
  const setNotes = previousRound
    ? []
    : collection.map((design, i) => ({
        design,
        label: 'Set ' + letter(i) + ' · ' + design.name,
        path: 'set/' + letter(i),
      }));
  const rows = new Map(),
    pending = new Map(),
    expanded = new Set(),
    status = new Map();
  const storage = 'wod-embed-review:v1';
  const summary = $('#picks');
  const endpoint = '/api/review';
  const local = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  function remember() {
    try {
      localStorage.setItem(storage, JSON.stringify([...rows.values()]));
      return true;
    } catch {
      return false;
    }
  }
  function readBrowser() {
    try {
      return JSON.parse(localStorage.getItem(storage)) || [];
    } catch {
      return [];
    }
  }
  function entry(item) {
    return rows.get(keyFor(item)) || { pick: null, comment: '' };
  }
  const description = (r) => (r.pick === 'current' ? 'Current' : r.pick ? r.pick + ' · ' + r.style : 'Undecided');
  function updateCount() {
    $('#pickCount').textContent = list.filter((i) => entry(i).pick).length + ' / ' + list.length;
  }
  function announce(key, message) {
    status.set(key, message);
    document.querySelectorAll('.decision').forEach((box) => {
      if (box.dataset.key === key) box.querySelector('.saveState').textContent = message;
    });
  }
  async function sync(r) {
    const key = r.key;
    clearTimeout(pending.get(key));
    pending.delete(key);
    if (!local) return;
    try {
      const resp = await fetch(endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(r),
        keepalive: true,
      });
      const latest = await resp.json();
      if (rows.get(key) !== r) return;
      if (resp.status === 409) {
        rows.set(key, latest);
        remember();
        announce(key, 'Updated in another tab. Reload to see it.');
        return;
      }
      if (!resp.ok || latest?.updated !== r.updated) throw Error('Write failed');
      announce(key, 'Saved locally');
    } catch {
      if (rows.get(key) === r) announce(key, remember() ? 'Saved in this browser only' : 'Save failed · Export your picks');
    }
  }
  function save(item, pick, comment, typing = false) {
    const key = keyFor(item);
    const design = item.design || designsFor(item).find((d, i) => letter(i) === pick);
    const row = {
      key,
      example: item.path,
      pick,
      style: design?.name || (pick === 'current' ? 'Current' : ''),
      model: design?.source || '',
      comment,
      updated: Math.max(Date.now(), (entry(item).updated || 0) + 1),
    };
    rows.set(key, row);
    const cached = remember();
    updateCount();
    if (!local) {
      announce(key, cached ? 'Saved in this browser' : 'Save failed · Export your picks');
      return;
    }
    announce(key, 'Saving…');
    clearTimeout(pending.get(key));
    if (typing)
      pending.set(
        key,
        setTimeout(() => sync(row), 350),
      );
    else sync(row);
  }
  function flush() {
    for (const key of pending.keys()) sync(rows.get(key));
  }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
  });
  async function load() {
    for (const row of readBrowser()) rows.set(row.key, row);
    if (local) {
      try {
        const resp = await fetch(endpoint, { cache: 'no-store' });
        if (!resp.ok) throw Error('Not connected');
        const remote = new Map((await resp.json()).map((row) => [row.key, row]));
        for (const [key, row] of remote) if ((rows.get(key)?.updated || 0) <= row.updated) rows.set(key, row);
        remember();
        for (const [key, row] of rows) if ((remote.get(key)?.updated || 0) < row.updated) sync(row);
      } catch {
        for (const key of rows.keys()) status.set(key, 'Saved in this browser only');
      }
    }
    for (const item of list) {
      const r = entry(item);
      const i = designsFor(item).findIndex((d) => d.name === r.style && d.source === r.model);
      if (i >= 0) item.variant = i;
    }
    updateCount();
  }
  function markChoice(b, item, i) {
    const picked = entry(item).pick === letter(i);
    b.classList.toggle('chosen', picked);
    b.setAttribute('aria-label', b.title + (picked ? ' · Picked' : ''));
  }
  function refresh(item) {
    const index = filtered.indexOf(item);
    const places = [$('#gallery').children[index]];
    if (dialog.open && filtered[selected] === item) places.push(dialog);
    for (const parent of places) {
      if (!parent) continue;
      parent.querySelector('.decision')?.replaceWith(bar(item, index, parent === dialog));
      parent.querySelectorAll('.picker button').forEach((b, i) => markChoice(b, item, i));
    }
  }
  function bar(item, index, inspector = false) {
    const r = entry(item),
      key = keyFor(item);
    const box = el('section', 'decision');
    box.dataset.key = key;
    box.setAttribute('aria-label', 'Review ' + key);
    const controls = el('div', 'decisionActions');
    function option(id, label) {
      const chosen = r.pick === id;
      const b = el(
        'button',
        'pickOption',
        chosen ? (id === 'current' ? 'Keeping current' : item.classic ? 'Picked Classic' : 'Picked ' + id) : label,
      );
      b.setAttribute('aria-pressed', chosen);
      b.title = chosen ? 'Remove pick' : label;
      if (chosen) b.prepend(iconNode('check'));
      b.onclick = () => {
        save(item, chosen ? null : id, entry(item).comment);
        refresh(item);
      };
      return b;
    }
    const v = letter(item.variant);
    if (view !== 'concepts' || inspector || r.pick === 'current') controls.append(option('current', 'Keep current'));
    if (view !== 'current' || inspector)
      controls.append(option(v, item.classic ? 'Pick Classic' : 'Pick ' + v + ' · ' + designsFor(item)[item.variant].name));
    if (r.pick && r.pick !== 'current' && (r.pick !== v || (view === 'current' && !inspector))) {
      const b = el('button', 'returnPick', 'View pick ' + r.pick);
      b.prepend(iconNode('check'));
      b.onclick = () => {
        choose(
          item,
          index,
          designsFor(item).findIndex((_, i) => letter(i) === r.pick),
        );
        if (inspector || view === 'current') inspect(index, true);
      };
      controls.append(b);
    }
    addComment(item, box, controls, index, inspector);
    if (item.matchMap && !previousRound) {
      const prior = rows.get(previousKey(item));
      if (prior?.pick || prior?.comment) {
        const details = el('details', 'prior');
        details.append(el('summary', '', prior.pick ? 'Previous pick · ' + description(prior) : 'Previous comment'));
        if (prior.comment) details.append(el('p', '', prior.comment));
        const link = el('a', '', 'See previous design');
        link.href =
          '?round=previous#preview=' +
          encodeURIComponent(item.path) +
          '&concept=' +
          (prior.pick && prior.pick !== 'current' ? prior.pick : 'A');
        details.append(link);
        box.append(details);
      }
    }
    return box;
  }
  function setBar(i) {
    const item = setNotes[i];
    const box = el('section', 'decision setReview');
    box.dataset.key = keyFor(item);
    const actions = el('div', 'decisionActions');
    actions.append(el('span', 'stageHint', 'Classic for 1v1 · Set ' + letter(i) + ' for teams and FFA'));
    addComment(item, box, actions);
    return box;
  }
  function addComment(item, box, controls, index, inspector) {
    const key = keyFor(item),
      r = entry(item);
    const state = el('span', 'saveState', status.get(key) || '');
    state.setAttribute('role', 'status');
    const caption = item.design ? 'Comment on set ' + item.path.slice(-1) : 'Comment';
    const comment = el('button', 'commentToggle', caption + (r.comment ? ' (1)' : ''));
    comment.prepend(iconNode('comment'));
    const editor = el('div', 'commentEditor');
    const area = el('textarea');
    area.rows = 2;
    area.maxLength = 4000;
    area.value = r.comment;
    area.placeholder = 'What should change in the next version?';
    area.setAttribute('aria-label', 'Comment on ' + key);
    function show(open) {
      editor.hidden = !open;
      comment.setAttribute('aria-expanded', open);
    }
    show(expanded.has(key) || !!(item.design && r.comment));
    comment.onclick = () => {
      const open = editor.hidden;
      if (open) expanded.add(key);
      else expanded.delete(key);
      show(open);
      if (open) area.focus();
    };
    area.oninput = () => {
      save(item, entry(item).pick, area.value, true);
      comment.lastChild.textContent = caption + (area.value ? ' (1)' : '');
      if (inspector) {
        const other = $('#gallery').children[index].querySelector('.decision');
        other.querySelector('textarea').value = area.value;
        other.querySelector('.commentToggle').lastChild.textContent = comment.lastChild.textContent;
      }
    };
    area.onblur = () => {
      if (pending.has(key)) sync(entry(item));
    };
    const label = el('label', '', r.pick ? 'Comment on ' + description(r) : 'Comment on ' + key);
    label.append(area);
    editor.append(label);
    controls.append(state, comment);
    box.append(controls, editor);
    return box;
  }
  function iconNode(name) {
    const i = el('i');
    i.innerHTML = icon(name);
    return i;
  }
  function showSummary() {
    const container = $('#pickList');
    container.replaceChildren();
    const filter = $('#pickFilter').value;
    if (filter === 'all' || filter === 'notes')
      setNotes.forEach((item, i) => {
        const r = entry(item);
        if (!r.comment.trim()) return;
        const b = el('button', 'pickRow');
        const info = el('span', 'pickText');
        info.append(el('strong', '', item.label + ' · ' + r.model), el('span', 'savedNote', r.comment));
        b.append(el('span', 'pickBlank', 'Set'), info, iconNode('next'));
        b.onclick = () => {
          summary.close();
          expanded.add(keyFor(item));
          selectSet(i);
          $('#setStage').scrollIntoView({ block: 'center' });
          $('#setStage textarea').focus({ preventScroll: true });
        };
        container.append(b);
      });
    for (const item of list) {
      const r = entry(item);
      if ((filter === 'picked' && !r.pick) || (filter === 'open' && r.pick) || (filter === 'notes' && !r.comment.trim()))
        continue;
      const b = el('button', 'pickRow');
      const img = el('img');
      img.alt = '';
      const v = designsFor(item).findIndex((_, i) => letter(i) === r.pick);
      if (v >= 0) {
        conceptArt(item, v, true).then(
          (url) => (img.src = url),
          () => (img.hidden = true),
        );
        b.append(img);
      } else if (r.pick === 'current' && item.current.image) {
        img.src = item.current.image;
        b.append(img);
      } else b.append(el('span', 'pickBlank', r.pick ? 'Text' : '—'));
      const info = el('span', 'pickText');
      info.append(
        el('strong', '', item.label),
        el('span', r.pick ? 'savedChoice' : '', description(r) + (r.model ? ' · ' + r.model : '')),
      );
      if (r.comment.trim()) info.append(el('span', 'savedNote', r.comment));
      b.append(info, iconNode('next'));
      b.onclick = () => {
        summary.close();
        if (v >= 0) item.variant = v;
        if (!filtered.includes(item)) {
          group = 'All links';
          $('#search').value = '';
        }
        view = 'compare';
        render();
        const i = filtered.indexOf(item);
        $('#gallery').children[i].scrollIntoView({ block: 'start' });
        if (r.comment) expanded.add(keyFor(item));
        inspect(i);
      };
      container.append(b);
    }
    if (!container.childElementCount) container.append(el('p', 'noPicks', 'No links in this view yet.'));
    $('#exportPicks').disabled = ![...list, ...setNotes].some((item) => entry(item).pick || entry(item).comment.trim());
  }
  $('#pickFilter').onchange = showSummary;
  $('#myPicks').onclick = () => {
    showSummary();
    summary.showModal();
  };
  $('#closePicks').onclick = () => summary.close();
  $('#exportPicks').onclick = () => {
    const records = [...list, ...setNotes].map(entry).filter((r) => r.pick || r.comment.trim());
    const blob = new Blob([JSON.stringify(records, null, 2) + '\n'], { type: 'application/json' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'embed-feedback.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return { bar, markChoice, load, setBar };
}
