import { closest, idOf, MeiDoc } from './mei';

// The order a score is played in: repeats and 1./2. endings, and the jumps
// written as words or signs (𝄋 segno, D.S., D.C., To Coda, 𝄌 Coda, Fine).
//
// Verovio plays a score in the order of its <expansion>: a list of sections
// and endings. Its MusicXML import writes one, but a jump added or removed in
// the editor would not change it, so the view copy always gets a new one,
// worked out here from the marks themselves.

export type Jump = 'segno' | 'coda' | 'tocoda' | 'ds' | 'dc' | 'fine';

type Info = {
  el: Element;
  start: boolean;
  end: boolean;
  ending: Element | null;
  endingNumbers: number[];
  jumps: Set<Jump>;
};

const TEXT_JUMPS: [RegExp, Jump][] = [
  [/^\s*to\s*(coda|𝄌)/i, 'tocoda'],
  [/\bD\.?\s*S\.?(\s|$|al|\b)|dal\s*segno/i, 'ds'],
  [/\bD\.?\s*C\.?(\s|$|al|\b)|da\s*capo/i, 'dc'],
  [/^\s*fine\s*$/i, 'fine'],
  [/^\s*(𝄌\s*)?coda\s*$/i, 'coda'],
];

/** What a control element in a measure asks for, if it is a jump. */
export function jumpOf(c: Element): Jump | null {
  if (c.localName === 'repeatMark') {
    const f = (c.getAttribute('func') ?? '').toLowerCase();
    if (f === 'segno') return 'segno';
    if (f === 'coda') return 'coda';
    if (f === 'dalsegno') return 'ds';
    if (f === 'dacapo') return 'dc';
    if (f === 'fine') return 'fine';
    return null;
  }
  if (c.localName !== 'dir') return null;
  const t = (c.getAttribute('type') ?? '').toLowerCase();
  if (t === 'tocoda') return 'tocoda';
  if (t === 'dalsegno') return 'ds';
  if (t === 'dacapo') return 'dc';
  if (t === 'fine') return 'fine';
  if (t === 'segno') return 'segno';
  if (t === 'coda') return 'coda';
  const text = (c.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 30) return null;
  for (const [re, j] of TEXT_JUMPS) if (re.test(text)) return j;
  return null;
}

function infoOf(doc: MeiDoc): Info[] {
  return doc.measures().map((m) => {
    const left = m.getAttribute('left') ?? '';
    const right = m.getAttribute('right') ?? '';
    const ending = closest(m, 'ending');
    const jumps = new Set<Jump>();
    for (const c of Array.from(m.children)) {
      const j = jumpOf(c);
      if (j) jumps.add(j);
    }
    return {
      el: m,
      start: left === 'rptstart' || left === 'rptboth',
      end: right === 'rptend' || right === 'rptboth',
      ending,
      endingNumbers: ending ? (ending.getAttribute('n') ?? ending.getAttribute('label') ?? '1').match(/\d+/g)?.map(Number) ?? [1] : [],
      jumps,
    };
  });
}

/** Measure indexes (0-based, in document order) in the order they are played. */
export function playOrder(doc: MeiDoc): number[] {
  const ms = infoOf(doc);
  const n = ms.length;
  if (!n) return [];
  const segno = ms.findIndex((m) => m.jumps.has('segno'));
  const codas = ms.map((m, i) => (m.jumps.has('coda') ? i : -1)).filter((i) => i >= 0);
  // The coda to jump to: the first 𝄌 after the first To Coda (a To Coda
  // often carries its own little 𝄌, so not that measure).
  const codaAfter = (i: number) => codas.find((c) => c > i) ?? -1;

  // Ending groups: the endings that follow each other.
  const groupOf = new Map<Element, Element[]>();
  let group: Element[] = [];
  let prevEnding: Element | null = null;
  ms.forEach((m, i) => {
    if (m.ending && m.ending !== prevEnding) {
      if (!(prevEnding && ms[i - 1]?.ending === prevEnding)) group = [];
      group.push(m.ending);
      groupOf.set(m.ending, group);
    }
    prevEnding = m.ending;
  });
  const firstOf = (e: Element) => ms.findIndex((m) => m.ending === e);
  const numbersOf = (e: Element) => ms[firstOf(e)].endingNumbers;

  /** Where a repeat that ends at `i` goes back to. */
  const startFor = (i: number) => {
    for (let k = i; k >= 0; k--) {
      if (ms[k].start) return k;
      // An earlier repeat ends here: this one starts after it.
      if (k < i && ms[k].end && !ms[k].ending) return k + 1;
    }
    return 0;
  };

  const order: number[] = [];
  const pass = new Map<number, number>(); // repeat start → pass number (1-based)
  const taken = new Map<number, number>(); // repeat end → times jumped back
  let jumped = false; // after D.S. / D.C.: no more repeats, To Coda and Fine count
  let i = 0;
  const limit = n * 12;
  while (i < n && order.length < limit) {
    const m = ms[i];
    // Entering a group of endings: play the one for this pass.
    if (m.ending && (i === 0 || ms[i - 1].ending !== m.ending) && !(i > 0 && ms[i - 1].ending && groupOf.get(ms[i - 1].ending!) === groupOf.get(m.ending))) {
      const g = groupOf.get(m.ending)!;
      const p = pass.get(startFor(i)) ?? 1;
      const want = jumped ? g[g.length - 1] : (g.find((e) => numbersOf(e).includes(p)) ?? null);
      if (want !== m.ending) {
        if (want) i = firstOf(want);
        else {
          // No ending for this pass: go on after the whole group.
          const last = g[g.length - 1];
          let k = firstOf(last);
          while (k < n && ms[k].ending === last) k++;
          i = k;
        }
        continue;
      }
    }
    order.push(i);
    // Jumps happen at the end of the measure.
    if (jumped && m.jumps.has('fine')) break;
    if (jumped && m.jumps.has('tocoda')) {
      const c = codaAfter(i);
      if (c >= 0) {
        i = c;
        continue;
      }
    }
    if (m.end && !jumped) {
      const s = startFor(i);
      const p = pass.get(s) ?? 1;
      let again: boolean;
      if (m.ending) {
        const g = groupOf.get(m.ending)!;
        const most = Math.max(...g.flatMap(numbersOf));
        again = p < most;
      } else again = (taken.get(i) ?? 0) < 1;
      if (again) {
        taken.set(i, (taken.get(i) ?? 0) + 1);
        pass.set(s, p + 1);
        i = s;
        continue;
      }
    }
    if (!jumped && (m.jumps.has('ds') || m.jumps.has('dc'))) {
      const to = m.jumps.has('ds') ? segno : 0;
      if (to >= 0) {
        jumped = true;
        i = to;
        continue;
      }
    }
    i++;
  }
  return order;
}

/**
 * Rebuild the score's sections so that the play order is a list of whole
 * sections and endings, and write it as the <expansion>. Works on a copy for
 * drawing and playing; the stored score keeps its own structure.
 */
export function withExpansion(doc: MeiDoc): void {
  const score = doc.all('score')[0];
  const top = score && Array.from(score.children).find((c) => c.localName === 'section');
  if (!top) return;
  const measures = doc.measures();
  if (!measures.length) return;
  const order = playOrder(doc);
  if (!order.length) return;

  // Units: a measure, or a whole ending. Other things (page and line breaks,
  // a new key or meter) go with the unit after them.
  type Unit = { el: Element; lead: Element[] };
  const units: Unit[] = [];
  let lead: Element[] = [];
  const walk = (parent: Element) => {
    for (const c of Array.from(parent.children)) {
      if (c.localName === 'expansion') continue;
      if (c.localName === 'section') walk(c);
      else if (c.localName === 'measure' || c.localName === 'ending') {
        units.push({ el: c, lead });
        lead = [];
      } else lead.push(c);
    }
  };
  walk(top);
  const tail = lead;
  const unitOf = new Map<Element, number>();
  units.forEach((u, k) => {
    if (u.el.localName === 'measure') unitOf.set(u.el, k);
    else for (const m of doc.all('measure', u.el)) unitOf.set(m, k);
  });
  if (measures.some((m) => !unitOf.has(m))) return; // a layout we do not know

  // Play order as units (an ending's measures count once).
  const seq: number[] = [];
  for (const i of order) {
    const u = unitOf.get(measures[i])!;
    if (units[u].el.localName === 'ending' && seq[seq.length - 1] === u && doc.all('measure', units[u].el)[0] !== measures[i]) continue;
    seq.push(u);
  }

  // Cut between two units unless the second always follows the first (and
  // the music does not stop or start in between).
  const START = -1;
  const END = -2;
  const next = new Map<number, Set<number>>();
  const prevs = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    if (!next.has(a)) next.set(a, new Set());
    next.get(a)!.add(b);
    if (!prevs.has(b)) prevs.set(b, new Set());
    prevs.get(b)!.add(a);
  };
  seq.forEach((u, k) => link(k > 0 ? seq[k - 1] : START, u));
  link(seq[seq.length - 1], END);
  const cut = (k: number) => {
    if (units[k].el.localName === 'ending' || units[k - 1].el.localName === 'ending') return true;
    const after = next.get(k - 1);
    const before = prevs.get(k);
    if (!after || !before) return true; // one of them is never played
    return after.size !== 1 || !after.has(k) || before.size !== 1 || !before.has(k - 1);
  };

  // Blocks: a run of units that is always played whole, or one ending.
  const blocks: { el: Element; first: number; last: number }[] = [];
  units.forEach((u, k) => {
    const open = blocks[blocks.length - 1];
    if (u.el.localName !== 'ending' && open && open.el.localName === 'section' && !cut(k)) open.last = k;
    else blocks.push({ el: u.el.localName === 'ending' ? u.el : doc.create('section'), first: k, last: k });
  });
  const blockOf: number[] = [];
  blocks.forEach((b, bi) => {
    for (let k = b.first; k <= b.last; k++) blockOf[k] = bi;
  });
  const plist: string[] = [];
  for (const u of seq) {
    const b = blocks[blockOf[u]];
    if (b.first === u) plist.push(`#${idOf(b.el)}`);
  }

  // Rebuild the top section: the expansion, then the blocks in page order.
  while (top.firstChild) top.removeChild(top.firstChild);
  top.appendChild(doc.create('expansion', { plist: plist.join(' ') }));
  for (const b of blocks) {
    if (b.el.localName === 'ending') {
      for (const l of units[b.first].lead) top.appendChild(l);
      top.appendChild(b.el);
      continue;
    }
    for (let k = b.first; k <= b.last; k++) {
      for (const l of units[k].lead) b.el.appendChild(l);
      b.el.appendChild(units[k].el);
    }
    top.appendChild(b.el);
  }
  for (const l of tail) top.appendChild(l);
  doc.reindex();
}
