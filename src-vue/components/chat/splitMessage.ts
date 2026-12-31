/** Leave sentence punctuation outside the link, keeping balanced parentheses in paths. */
function trimLinkEnd(url: string): string {
  let depth = 0;
  let end = 0;
  for (let i = 0; i < url.length; i++) {
    const char = url[i];
    if (char === '(') depth++;
    if (char === ')') {
      if (depth === 0) continue;
      depth--;
    }
    // A later URL character keeps any preceding punctuation in the path.
    if (!`.,:;!?'"’”`.includes(char)) end = i + 1;
  }
  return url.slice(0, end);
}

/** Split chat text into plain segments and link segments for rendering. */
export function splitMessage(txt: string): Array<{ text: string; href?: string }> {
  const re = /(https?:\/\/)\S+/g;
  const segments: Array<{ text: string; href?: string }> = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(txt)) !== null) {
    const href = trimLinkEnd(m[0]);
    if (href === m[1]) continue;
    if (m.index > last) segments.push({ text: txt.slice(last, m.index) });
    segments.push({ text: href, href });
    last = m.index + href.length;
  }
  if (last < txt.length) segments.push({ text: txt.slice(last) });
  return segments.length ? segments : [{ text: txt }];
}
