import { htmlToText } from './html-to-text.js';

describe('htmlToText', () => {
  it.each([
    [
      '<p>Warm &amp; dry.</p>\n<p>&bull; 4&#39;&#39; inseam.<br />&bull; Snug&nbsp;fit</p>',
      "Warm & dry. • 4'' inseam. • Snug fit",
    ],
    ['<style>#html-body{color:red}</style><div>Coat</div>', 'Coat'],
    ['a<script>alert(1)</script>b<!-- c -->d', 'a b d'],
    ['one<br>two', 'one two'],
    ['&unknown; &#x2014; &#0;', '&unknown; —'],
    ['&#9999999;', ''],
    ['', ''],
  ])('%j → %j', (html, text) => {
    expect(htmlToText(html)).toBe(text);
  });
});
