import assert from 'node:assert/strict';
import { test } from 'node:test';

import { faqScripts } from '../src/product/faq';

test('FAQ markup uses the visible text and safely embeds it in HTML', () => {
  assert.deepEqual(faqScripts([]), []);
  const answer = '</script>input';
  const [script] = faqScripts([{ question: 'How?', answer }]);
  assert.equal(script.children.includes('<'), false);
  const data = JSON.parse(script.children);
  assert.equal(data['@type'], 'FAQPage');
  assert.equal(data.mainEntity[0].name, 'How?');
  assert.equal(data.mainEntity[0].acceptedAnswer.text, answer);
});
