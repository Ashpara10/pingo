import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { InvitationCard } from '../src/app/InvitationCard';
import { initialState } from '../src/session/state';

it('keeps static invitation instructions out of room connection status announcements', () => {
  const current = {
    ...initialState(), invitation: 'http://localhost/#join=room.invite', roomCode: '000042',
  };
  const markup = renderToStaticMarkup(createElement('main', null,
    createElement('div', { role: 'status' }, 'Waiting for sender…'),
    createElement(InvitationCard, { current, onCopyError() {} }),
  ));
  expect(markup).toContain('Only approved people see the shared files.');
  expect(markup.match(/role="status"/g)).toHaveLength(1);
  expect(markup).toContain('aria-live="polite"');
  expect(markup).toContain('aria-atomic="true"');
});
