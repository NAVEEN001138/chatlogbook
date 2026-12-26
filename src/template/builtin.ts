import type { AboutField, Template, TemplateField } from './template.js';

const about = (label: string, key: string, required = false, help = ''): AboutField => ({
  label,
  key,
  required,
  help,
});

const auto = (label: string, value: TemplateField['value']): TemplateField => ({
  label,
  value,
  required: false,
  help: '',
});

const student = (label: string, key: string, help: string): TemplateField => ({
  label,
  value: `student.${key}`,
  required: true,
  help,
});

const AIM = student('Aim', 'aim', 'What did you want to achieve with this prompt?');

const general: Template = {
  name: 'general',
  title: 'AI-use log',
  intro: '',
  layout: 'forms',
  page: 'portrait',
  about: [
    about('Name', 'name', true),
    about('Student ID', 'studentId'),
    about('Course', 'course', true),
    about('Assignment', 'assignment', true),
  ],
  fields: [
    auto('Date', 'date'),
    auto('Tool', 'tool'),
    auto('Model', 'model'),
    AIM,
    auto('Prompt', 'prompt'),
    auto('Output', 'output'),
    student('Changes made', 'changes', 'What did you change in the output before using it?'),
    student('Reflection', 'reflection', 'Was it correct and useful? How did you check it?'),
  ],
  closing: [],
};

/** Column order follows Utrecht University's public example log. Not made or approved by them. */
const utrechtStyle: Template = {
  name: 'utrecht-style',
  title: 'AI prompt log',
  intro: '',
  layout: 'table',
  page: 'landscape',
  about: [
    about('Name', 'name', true),
    about('Student ID', 'studentId', true),
    about('Course', 'course', true),
    about('Assignment', 'assignment', true),
    about('Date of this version', 'logDate', true),
  ],
  fields: [
    auto('Date', 'date'),
    auto('AI tool', 'toolAndModel'),
    AIM,
    auto('Prompt input', 'prompt'),
    auto('Output', 'output'),
    student('Reflection', 'reflection', 'How did you judge the output, and what did you use?'),
  ],
  closing: [
    about(
      'Reflection on AI use',
      'overallReflection',
      true,
      'Whether, how and why you used AI for this assignment.',
    ),
  ],
};

/** Field order follows Maastricht University's public diary form. Not made or approved by them. */
const maastrichtStyle: Template = {
  name: 'maastricht-style',
  title: 'Generative AI diary',
  intro: '',
  layout: 'forms',
  page: 'portrait',
  about: [
    about('Name', 'name', true),
    about('Course', 'course', true),
    about('Assignment', 'assignment', true),
    about('Course coordinator', 'coordinator', true),
    about('Date', 'logDate', true),
  ],
  fields: [
    student('1. What the output was used for', 'aim', 'For example: outline, grammar, debugging.'),
    auto('2. Date of the query', 'date'),
    auto('3. AI tool and version', 'toolAndModel'),
    auto('4. Prompt', 'prompt'),
    auto('5. Output', 'output'),
    student('6. Changes made to the output', 'changes', 'Write "none" if you changed nothing.'),
    student('7. How useful the output was', 'reflection', 'To what extent did it help you?'),
  ],
  closing: [],
};

export const BUILTIN_TEMPLATES: readonly Template[] = [general, utrechtStyle, maastrichtStyle];
