/** Leave sentence punctuation outside the link, keeping balanced parentheses in paths. */
function trimLinkEnd(url: string): string {
  let extraClosers = url.split(')').length - url.split('(').length;
  let end = url.length;
  while (end > 0) {
    const last = url[end - 1];
    if (last === ')' && extraClosers > 0) extraClosers--;
    else if (last !== '.' && last !== ',') break;
    end--;
  }
  return url.slice(0, end);
}

/** Split chat text into plain segments and link segments for rendering. */
export function splitMessage(txt: string): Array<{ text: string; href?: string }> {
  const re = /(https?:\/\/[^\s]+)/g;
  const segments: Array<{ text: string; href?: string }> = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(txt)) !== null) {
    const href = trimLinkEnd(m[0]);
    if (href.endsWith('://')) continue;
    if (m.index > last) segments.push({ text: txt.slice(last, m.index) });
    segments.push({ text: href, href });
    last = m.index + href.length;
  }
  if (last < txt.length) segments.push({ text: txt.slice(last) });
  return segments.length ? segments : [{ text: txt }];
}
