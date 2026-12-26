import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUILTIN_TEMPLATES } from '../src/template/builtin.js';
import { parseTemplate } from '../src/template/template.js';

const minimal = {
  format: 'chatlogbook-template/1',
  name: 'cs',
  title: 'Log',
  fields: [
    { label: 'P', value: 'prompt' },
    { label: 'O', value: 'output' },
  ],
};
const parse = (template: unknown) => parseTemplate(JSON.stringify(template), 'course.json');

describe('course templates', () => {
  it('fills in what is optional', () => {
    const template = parse(minimal);
    assert.equal(template.layout, 'forms');
    assert.equal(template.page, 'portrait');
    assert.deepEqual(template.about, []);
    assert.equal(template.fields[0]?.required, false);
  });

  it('accepts what the built-in templates use', () => {
    for (const template of BUILTIN_TEMPLATES) {
      const same = parse({ format: 'chatlogbook-template/1', ...template });
      assert.deepEqual(same, template);
    }
  });

  it('reports every mistake at once, in plain words', () => {
    const wrong = {
      ...minimal,
      title: '',
      layout: 'grid',
      colour: 'red',
      about: [
        { label: 'Name', key: 'full name' },
        { label: 'x', key: 'a' },
        { label: 'y', key: 'a' },
      ],
      fields: [
        { label: 'P', value: 'promt' },
        { label: 'O', value: 'output', required: true },
        { label: 'O', value: 'output' },
        'text',
      ],
    };
    assert.throws(
      () => parse(wrong),
      (error: Error) => {
        for (const part of [
          'needs "title" as text',
          '"layout" to be one of: forms, table',
          'unknown setting "colour"',
          'about[1] has the key "full name"',
          'key "a" more than once',
          'fields[1] has the unknown value "promt"',
          'fields[2] can only be "required" when the student writes it',
          'use "output" more than once',
          'fields[4] must be a group',
          'must contain the value "prompt"',
        ]) {
          assert.ok(error.message.includes(part), `missing: ${part}\n${error.message}`);
        }
        return true;
      },
    );
  });

  it('points at a missing comma', () => {
    assert.throws(() => parseTemplate('{\n "a": 1\n "b": 2 }', 'course.json'), /line 3/);
    assert.throws(() => parse({ hello: 1 }), /not a template/);
  });
});
