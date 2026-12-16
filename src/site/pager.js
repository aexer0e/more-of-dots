export function pager(state, total, per, label) {
  const pages = Math.ceil(total / per);
  if (pages <= 1) return "";
  const first = state.page * per;
  const near = [...new Set([0, state.page - 1, state.page, state.page + 1, pages - 1])].filter((i) => i >= 0 && i < pages).sort((a, b) => a - b);
  let numbers = "",
    previous = -1;
  for (const i of near) {
    if (i > previous + 1) numbers += '<span class="page-gap" aria-hidden="true">…</span>';
    numbers += `<button type="button" class="btn page-number" data-page="${i}" aria-label="Page ${i + 1}"${i === state.page ? ' aria-current="page"' : ""}>${i + 1}</button>`;
    previous = i;
  }
  return `<nav class="pager" aria-label="${label}"><span class="note">Showing ${first + 1} to ${Math.min(total, first + per)} of ${total}</span><div>
    <button type="button" class="btn" data-page="${state.page - 1}"${state.page === 0 ? " disabled" : ""}>Previous</button>${numbers}
    <button type="button" class="btn" data-page="${state.page + 1}"${state.page === pages - 1 ? " disabled" : ""}>Next</button></div></nav>`;
}
