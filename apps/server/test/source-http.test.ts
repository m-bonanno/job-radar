import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stripHtml } from '../src/sources/http.ts';

// What the job APIs' HTML descriptions become: plain text

describe('stripHtml', () => {
  it('keeps the line breaks and drops the tags', () => {
    assert.equal(stripHtml('<p>Segreteria</p><ul><li>Agenda</li><li>Accoglienza</li></ul>'), 'Segreteria\nAgenda\nAccoglienza');
    assert.equal(stripHtml(undefined), undefined);
  });

  it('decodes each entity once: "&amp;lt;" is the text "&lt;" (CodeQL #13)', () => {
    assert.equal(stripHtml('Rossi &amp; figli, 3 &lt; 5, &quot;subito&quot;, l&#39;ufficio'), 'Rossi & figli, 3 < 5, "subito", l\'ufficio');
    assert.equal(stripHtml('scrivi &amp;lt;b&amp;gt;'), 'scrivi &lt;b&gt;');
  });
});
