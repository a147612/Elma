// The MEI code (src/lib/music) works on a DOM. Browsers and the jsdom tests
// have one; on the server, linkedom provides DOMParser and XMLSerializer.
import { DOMParser as LinkeDOMParser } from 'linkedom';

const g = globalThis as unknown as { DOMParser?: unknown; XMLSerializer?: unknown };

class XMLSerializerShim {
  serializeToString(node: { toString(): string }): string {
    return node.toString();
  }
}

class DOMParserShim {
  parseFromString(text: string, type: string) {
    const kind = type === 'application/xml' ? 'text/xml' : type;
    return new LinkeDOMParser().parseFromString(text, kind as 'text/xml');
  }
}

type Finder = (this: unknown, name: string) => unknown[];

/** linkedom has no getElementsByTagName('*'); MeiDoc uses it to index ids. */
function patchWildcard() {
  const d = new LinkeDOMParser().parseFromString('<a><b/></a>', 'text/xml');
  for (const start of [d, d.documentElement] as object[]) {
    let proto: object | null = Object.getPrototypeOf(start);
    while (proto && !Object.prototype.hasOwnProperty.call(proto, 'getElementsByTagName')) proto = Object.getPrototypeOf(proto);
    if (!proto) continue;
    const p = proto as { getElementsByTagName: Finder & { elmaPatched?: boolean } };
    if (p.getElementsByTagName.elmaPatched) continue;
    const orig = p.getElementsByTagName;
    const patched = function (this: { querySelectorAll(s: string): ArrayLike<unknown> }, name: string) {
      if (name !== '*') return orig.call(this, name);
      return Array.from(this.querySelectorAll('*'));
    } as Finder & { elmaPatched?: boolean };
    patched.elmaPatched = true;
    p.getElementsByTagName = patched;
  }
}

export function installDom(force = false) {
  patchWildcard();
  if (force || !g.DOMParser) g.DOMParser = DOMParserShim;
  if (force || !g.XMLSerializer) g.XMLSerializer = XMLSerializerShim;
}

installDom();
