import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { AuthError } from '../src/components/auth/AuthFormShell.jsx';
import Button from '../src/components/common/Button.jsx';
import Card from '../src/components/common/Card.jsx';
import FormField from '../src/components/common/FormField.jsx';
import Input from '../src/components/common/Input.jsx';
import Loader from '../src/components/common/Loader.jsx';
import StatusBadge from '../src/components/common/StatusBadge.jsx';

it.each([
  [400, 'Invalid request body'],
  [400, 'Invalid OTP'],
  [401, 'Invalid credentials'],
  [429, 'Too many requests'],
  [500, 'Service error'],
  [503, 'Destination resolution is temporarily unavailable. Try again later.'],
  [null, 'Network error'],
])('hides request IDs for %s: %s', (status, message) => {
  const retryAfterSeconds = status === 429 ? 45 : null;
  render(<AuthError failure={{ status, message, requestId: 'test-id', retryAfterSeconds }} />);
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(message);
  expect(alert).not.toHaveTextContent(/Request ID|test-id/);
  if (status === 429) expect(alert).toHaveTextContent('Try again in 45 seconds.');
});

it('supports native button activation and explicit submit inside a form', async () => {
  const user = userEvent.setup();
  const action = vi.fn();
  const submit = vi.fn((event) => event.preventDefault());
  render(
    <form onSubmit={submit}>
      <Button onClick={action}>Action</Button>
      <Button type="submit">Submit</Button>
    </form>,
  );
  const actionButton = screen.getByRole('button', { name: 'Action' });
  expect(actionButton).toHaveAttribute('type', 'button');
  await user.click(actionButton);
  expect(action).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Submit' }));
  expect(submit).toHaveBeenCalledOnce();
});

it('blocks disabled and loading activation and exposes the loading name', async () => {
  const user = userEvent.setup();
  const click = vi.fn();
  render(
    <>
      <Button disabled onClick={click}>Unavailable</Button>
      <Button loading loadingText="Saving" onClick={click}>Save</Button>
    </>,
  );
  const disabled = screen.getByRole('button', { name: 'Unavailable' });
  const loading = screen.getByRole('button', { name: 'Saving' });
  expect(disabled).toBeDisabled();
  expect(loading).toBeDisabled();
  expect(loading).toHaveAttribute('aria-busy', 'true');
  await user.click(disabled);
  await user.click(loading);
  expect(click).not.toHaveBeenCalled();
});

it('forwards the Input ref, native attributes and events for an uncontrolled field', async () => {
  const user = userEvent.setup();
  const ref = createRef();
  const change = vi.fn();
  const blur = vi.fn();
  render(<Input id="email" name="email" ref={ref} aria-label="Email" type="email" autoComplete="email"
    defaultValue="a" required onChange={change} onBlur={blur} />);
  const input = screen.getByRole('textbox', { name: 'Email' });
  expect(ref.current).toBe(input);
  expect(input).toHaveAttribute('type', 'email');
  expect(input).toHaveAttribute('id', 'email');
  expect(input).toHaveAttribute('name', 'email');
  expect(input).toHaveAttribute('autocomplete', 'email');
  expect(input).toBeRequired();
  await user.type(input, 'b');
  expect(input).toHaveValue('ab');
  await user.tab();
  expect(change).toHaveBeenCalled();
  expect(blur).toHaveBeenCalledOnce();
});

it('supports controlled values and explicit invalid or disabled props', async () => {
  const user = userEvent.setup();
  function ControlledInput() {
    const [value, setValue] = useState('');
    return <Input aria-label="Display name" value={value} invalid onChange={(event) => setValue(event.target.value)} />;
  }
  render(<><ControlledInput /><Input aria-label="Read only sample" disabled /></>);
  const input = screen.getByRole('textbox', { name: 'Display name' });
  await user.type(input, 'Wolf');
  expect(input).toHaveValue('Wolf');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('textbox', { name: 'Read only sample' })).toBeDisabled();
});

it('associates the field label, required flag, existing description, and error accessibility', () => {
  render(
    <>
      <p id="external">Account profile</p>
      <FormField label="Name" description="Use your display name." error="Enter a name." required>
        <Input id="name" aria-describedby="external" />
      </FormField>
    </>,
  );
  const input = screen.getByRole('textbox', { name: 'Name' });
  expect(screen.getByText('Name').control).toBe(input);
  expect(input).toHaveAttribute('id', 'name');
  expect(input).toBeRequired();
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveAccessibleDescription('Account profile Use your display name. Enter a name.');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.');
});

it('assigns a generated label target without invalid semantics for an empty error', () => {
  render(<FormField label="Name" error=""><Input /></FormField>);
  expect(screen.getByLabelText('Name')).not.toHaveAttribute('aria-invalid');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('provides a labeled loading status and readable text for status variants', () => {
  render(
    <Card role="group" aria-label="Results">
      <Loader label="Loading results" />
      <Loader label={null} />
      <StatusBadge variant="success">Ready</StatusBadge>
      <StatusBadge variant="warning" aria-label="Check required" />
    </Card>,
  );
  expect(screen.getByRole('group', { name: 'Results' })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Loading results');
  expect(screen.getByText('Ready')).toBeVisible();
  expect(screen.getByText('Check required')).toBeVisible();
});
