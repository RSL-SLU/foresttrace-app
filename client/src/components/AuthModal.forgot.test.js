import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AuthModal from './AuthModal';

let mockAuth;
jest.mock('../context/AuthContext', () => ({ useAuth: () => mockAuth }));

const base = {
  authModalOpen: true,
  closeAuthModal: jest.fn(),
  setAuthModalMode: jest.fn(),
  isInitialized: true,
  login: jest.fn(),
  loginWithGoogle: jest.fn(),
  register: jest.fn(),
  requestPasswordReset: jest.fn(),
  bootstrapAdmin: jest.fn(),
  googleClientId: null,
  turnstileSiteKey: null,
};

test('the sign-in form links to the forgot-password form', () => {
  mockAuth = { ...base, authModalMode: 'login', setAuthModalMode: jest.fn() };
  render(<AuthModal />);
  fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
  expect(mockAuth.setAuthModalMode).toHaveBeenCalledWith('forgot');
});

test('sign-up and first-admin setup have no forgot-password link', () => {
  mockAuth = { ...base, authModalMode: 'register' };
  const { unmount } = render(<AuthModal />);
  expect(screen.queryByRole('button', { name: 'Forgot password?' })).not.toBeInTheDocument();
  unmount();
  mockAuth = { ...base, authModalMode: 'bootstrap' };
  render(<AuthModal />);
  expect(screen.queryByRole('button', { name: 'Forgot password?' })).not.toBeInTheDocument();
});

test('the forgot-password form asks only for the email, with the bot checks', () => {
  mockAuth = { ...base, authModalMode: 'forgot', googleClientId: 'abc.apps.googleusercontent.com', turnstileSiteKey: 'site-key' };
  render(<AuthModal />);
  expect(screen.getByText('Reset your password')).toBeInTheDocument();
  expect(screen.getByLabelText('Email Address')).toBeInTheDocument();
  expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  expect(screen.queryByTestId('google-signin')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sign Up' })).not.toBeInTheDocument();
  expect(screen.getByTestId('turnstile')).toBeInTheDocument();
  // Waits for the "I'm human" check
  expect(screen.getByRole('button', { name: 'Send reset link' })).toBeDisabled();
});

test('requesting a link shows the confirmation', async () => {
  mockAuth = {
    ...base,
    authModalMode: 'forgot',
    requestPasswordReset: jest.fn().mockResolvedValue('If an account exists for this address, we’ve emailed it a link.'),
  };
  render(<AuthModal />);
  fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'jane@example.org' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));

  expect(await screen.findByRole('status')).toHaveTextContent('If an account exists for this address');
  expect(mockAuth.requestPasswordReset).toHaveBeenCalledWith('jane@example.org', { turnstileToken: null, website: '' });
  expect(screen.queryByLabelText('Email Address')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Back to sign in' })).toBeInTheDocument();
});

test('a failed request shows the error and keeps the form', async () => {
  mockAuth = {
    ...base,
    authModalMode: 'forgot',
    requestPasswordReset: jest.fn().mockRejectedValue(new Error('Too many password reset requests from your network.')),
  };
  render(<AuthModal />);
  fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'jane@example.org' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));

  expect(await screen.findByText('Too many password reset requests from your network.')).toBeInTheDocument();
  expect(screen.getByLabelText('Email Address')).toHaveValue('jane@example.org');
});
