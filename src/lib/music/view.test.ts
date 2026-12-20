// @vitest-environment node
// What Verovio draws from a recognised score: no blank measures from staves
// Audiveris marked "not printed", no key/time signatures restated mid-line.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeHandlers } from './verovioCore';
import { closest, MeiDoc } from './mei';
import { viewCopy } from './view';
import { installDom } from '../../mcp/dom';
import xml from './__fixtures__/test.musicxml?raw';

let mei = '';
let tk: VerovioToolkit;
beforeAll(async () => {
  installDom(true);
  tk = new VerovioToolkit(await createVerovioModule());
  mei = makeHandlers(() => tk).convert({ text: xml });
}, 60_000);

const VIEW = { showHidden: false, lyrics: true };

function svgOf(text: string): string {
  tk.setOptions({ breaks: 'none' });
  expect(tk.loadData(text)).toBeTruthy();
  return tk.renderToSVG(1);
}

type Sig = { key?: string; meter?: [number, number]; staff?: number };

/** A scoreDef between measures, as Verovio writes key/meter changes. */
function defBefore(doc: MeiDoc, measure: Element, s: Sig) {
  const sd = doc.create('scoreDef');
  let into = sd;
  if (s.staff) {
    const grp = doc.create('staffGrp');
    into = doc.create('staffDef', { n: s.staff });
    grp.appendChild(into);
    sd.appendChild(grp);
  }
  if (s.key) into.appendChild(doc.create('keySig', { sig: s.key }));
  if (s.meter) into.appendChild(doc.create('meterSig', { count: s.meter[0], unit: s.meter[1] }));
  measure.parentNode!.insertBefore(sd, measure);
}

describe('viewCopy', () => {
  it('draws a measure whose staves Audiveris marked not printed', () => {
    const doc = new MeiDoc(mei);
    const m2 = doc.measures()[1];
    for (const st of doc.all('staff', m2)) st.setAttribute('visible', 'false');
    // Verovio keeps the notes but hides the whole staff group.
    const hidden = (svg: string) => svg.match(/<g id="[^"]+" class="staff" visibility="hidden"/g)?.length ?? 0;
    expect(hidden(svgOf(doc.toString()))).toBe(2);
    expect(hidden(svgOf(viewCopy(doc, VIEW)))).toBe(0);
  });

  it('drops key and time signatures that only restate the current ones', () => {
    const doc = new MeiDoc(mei);
    const [, , , , m5, m6, m7] = doc.measures();
    const key = doc.firstKey().fifths;
    const sig = key ? `${Math.abs(key)}${key < 0 ? 'f' : 's'}` : '0';
    const meter = doc.firstMeter()!;
    const other = key === 2 ? '3s' : '2s';
    defBefore(doc, m5, { key: sig, meter: [meter.count, meter.unit] });
    defBefore(doc, m6, { key: other, meter: [meter.count, meter.unit] });
    defBefore(doc, m7, { key: other, staff: 2 });
    const inBody = (d: MeiDoc) => d.all('scoreDef').filter((e) => closest(e, 'section'));
    expect(inBody(doc)).toHaveLength(3);
    const view = new MeiDoc(viewCopy(doc, VIEW));
    const body = inBody(view);
    // Before m5: nothing new, gone. Before m6: the key change stays, the meter goes.
    // Before m7: staff 2 already has that key from m6, gone.
    expect(body).toHaveLength(1);
    expect(body[0].nextElementSibling?.getAttribute('n')).toBe(m6.getAttribute('n'));
    expect(view.all('keySig', body[0])).toHaveLength(1);
    expect(view.all('meterSig', body[0])).toHaveLength(0);
    expect(svgOf(view.toString())).toContain('<svg');
  });

  it('knows the key when the first one is written per staff', () => {
    const doc = new MeiDoc(mei);
    const head = doc.all('scoreDef')[0];
    for (const ks of doc.all('keySig', head)) ks.parentNode!.removeChild(ks);
    head.removeAttribute('key.sig');
    for (const sd of doc.all('staffDef', head)) sd.appendChild(doc.create('keySig', { sig: '1f' }));
    defBefore(doc, doc.measures()[4], { key: '1f' });
    const view = new MeiDoc(viewCopy(doc, VIEW));
    expect(view.all('scoreDef').filter((e) => closest(e, 'section'))).toHaveLength(0);
  });
});
