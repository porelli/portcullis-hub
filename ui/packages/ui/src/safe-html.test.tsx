import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { SafeHtml } from './safe-html';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Every element under root, and every attribute on each. */
function attrs(root: Element): string[] {
  return Array.from(root.querySelectorAll('*')).flatMap((el) =>
    Array.from(el.attributes).map((a) => `${el.tagName.toLowerCase()} ${a.name}`)
  );
}

function renderHtml(html: string) {
  const { container } = render(<SafeHtml html={html} />);
  return container.firstElementChild as HTMLElement;
}

describe('<SafeHtml>', () => {
  it('keeps the allowlist and drops the rest', () => {
    const inner = vi.spyOn(Element.prototype, 'innerHTML', 'set');
    const box = renderHtml(
      '<p>a <strong>b</strong><img src=x onerror=1><script>x</script><a href="javascript:1">l</a><a href="https://e.org">e</a></p>'
    );
    expect(inner).not.toHaveBeenCalled();

    const p = box.querySelector('p')!;
    expect(p).toBeTruthy();
    expect(p.querySelector('strong')!.textContent).toBe('b');
    // The javascript: link is its text, with no link; the script's text is gone.
    expect(p.textContent).toBe('a ble');
    expect(box.querySelector('img')).toBeNull();
    expect(box.querySelector('script')).toBeNull();

    const links = box.querySelectorAll('a');
    expect(links).toHaveLength(1);
    const link = links[0]!;
    expect(link.getAttribute('href')).toBe('https://e.org/');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.textContent).toBe('e');

    expect(attrs(box).filter((a) => / on|style/.test(a))).toEqual([]);
  });

  it('a link keeps only an http(s) href', () => {
    const box = renderHtml(
      '<p><a href=" javascript:1">j</a> <a href="HTTPS://e.org">u</a> <a href="//e.org">r</a> <a href="http://h.org/x">h</a> <a href="/rel">p</a> <a href="java&#9;script:1">t</a> <a>n</a></p>'
    );
    const links = Array.from(box.querySelectorAll('a'));
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['u', 'https://e.org/'],
      ['h', 'http://h.org/x'],
    ]);
    // Dropped links keep their text.
    expect(box.querySelector('p')!.textContent).toBe('j u r h p t n');
    for (const a of links) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.getAttribute('target')).toBe('_blank');
    }
  });

  it('nested disallowed elements keep their text; script and style lose theirs', () => {
    const box = renderHtml(
      '<div><section><span>one <font color=red><u>two</u></font></span></section><style>p{color:red}</style><ul><li><em>three</em><iframe src="https://e.org"></iframe></li></ul><svg><text>four</text><script>alert(1)</script></svg></div>'
    );
    expect(box.textContent).toBe('one twothreefour');
    expect(Array.from(box.querySelectorAll('*')).map((e) => e.tagName.toLowerCase())).toEqual(['ul', 'li', 'em']);
  });

  it('no element carries an on* or style attribute, nor any other', () => {
    const box = renderHtml(
      '<p class="x" id="y" style="color:red" onclick="1" data-x="1"><strong onmouseover="1" style="x">s</strong><code title="t">c</code><a href="https://e.org" onclick="1" style="x" title="t" rel="opener" target="_self">l</a><br onload="1"></p><h3 style="x">h</h3><blockquote onfocus="1">q</blockquote><pre>pre</pre>'
    );
    expect(attrs(box)).toEqual(['a href', 'a target', 'a rel']);
    expect(Array.from(box.querySelectorAll('*')).map((e) => e.tagName.toLowerCase())).toEqual([
      'p', 'strong', 'code', 'a', 'br', 'h3', 'blockquote', 'pre',
    ]);
  });

  it('the wrapper takes className and passes axe', async () => {
    const { container } = render(<SafeHtml html="<p>Sign in <b>with</b> Portcullis.</p>" className="extra" />);
    const box = container.firstElementChild as HTMLElement;
    expect(box.className).toContain('extra');
    expect(box.innerHTML).toBe('<p>Sign in <b>with</b> Portcullis.</p>');
    const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
