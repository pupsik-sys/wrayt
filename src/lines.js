// A block can hold several visual lines joined by Shift+Enter line breaks.
// Before changing block type, split those breaks around the cursor so only the current line changes.
export function isolateLine(editor) {
  const { state, view } = editor;
  const { $from, $to } = state.selection;
  if ($from.parent !== $to.parent || !$from.parent.isTextblock) return;
  const parent = $from.parent, start = $from.start();
  let before = -1, after = -1;
  parent.forEach((child, offset) => {
    if (child.type.name !== 'hardBreak') return;
    const pos = start + offset;
    if (pos < $from.pos) before = pos;
    else if (pos >= $to.pos && after < 0) after = pos;
  });
  if (before < 0 && after < 0) return;
  let tr = state.tr;
  // later position first so the earlier one stays valid
  for (const pos of [after, before].filter((p) => p >= 0)) tr = tr.delete(pos, pos + 1).split(pos);
  view.dispatch(tr);
}

